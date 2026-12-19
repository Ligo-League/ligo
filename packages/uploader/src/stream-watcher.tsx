import { acceptsR6, R6_HEAD_BYTES, type Parser } from '@ligo/parsers';
import { browserParser } from '@ligo/parsers/browser';
import { r6RoundEnd } from '@ligo/titles';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { format } from './config.ts';
import {
  readyRounds,
  simulationTimes,
  startWatch,
  type ListedRound,
  type RoundWatch,
} from './round-watch.ts';
import { watcherConfigSchema, type WatcherConfig, type WatcherMessage } from './watcher-config.ts';

// The stream's events (beta, maintainer, 19 December 2026): on the PC that plays or watches the
// match, the page follows the game's MatchReplay folder and sends each round's file, read by the
// same parser as the uploader, as soon as the game has written it. Or it sends a past match's
// rounds one by one, as if live, to try the events before a match.

// The File System Access API, in Chrome and Edge only; not in TypeScript's DOM types yet.
interface FileEntry {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
}
interface FolderEntry {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileEntry | FolderEntry>;
}
type FolderPicker = (options?: { id?: string; mode?: 'read' }) => Promise<FolderEntry>;
const folderPicker = (): FolderPicker | null =>
  (window as unknown as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker ?? null;

const ROUND_FILE = /\.rec$/i;
/** Lobbies looked into at each look, the newest first: a match's, or the one just started. */
const LOBBIES = 2;

async function entries(folder: FolderEntry): Promise<(FileEntry | FolderEntry)[]> {
  const list: (FileEntry | FolderEntry)[] = [];
  for await (const entry of folder.values()) list.push(entry);
  return list;
}

/** The round files of the folder picked: a lobby's own, or the newest lobbies' in MatchReplay. */
async function lookAt(root: FolderEntry): Promise<Map<string, FileEntry>> {
  const top = await entries(root);
  const files = new Map<string, FileEntry>();
  const add = (folder: string, list: (FileEntry | FolderEntry)[]) => {
    for (const entry of list)
      if (entry.kind === 'file' && ROUND_FILE.test(entry.name))
        files.set(`${folder}/${entry.name}`, entry);
  };
  add(root.name, top);
  if (files.size > 0) return files;
  const lobbies = top
    .filter((entry): entry is FolderEntry => entry.kind === 'directory')
    .sort((x, y) => y.name.localeCompare(x.name))
    .slice(0, LOBBIES);
  for (const lobby of lobbies) add(lobby.name, await entries(lobby));
  return files;
}

async function listed(files: Map<string, FileEntry>): Promise<ListedRound[]> {
  return Promise.all(
    [...files].map(async ([path, entry]) => ({ path, size: (await entry.getFile()).size })),
  );
}

type View =
  | { kind: 'idle' }
  | { kind: 'watching'; folder: string; sent: number; last: number | null }
  | { kind: 'simulating'; folder: string; sent: number; total: number }
  | { kind: 'simulated'; folder: string };

/** One watch or one simulation: its clock and its parser, stopped together. */
interface Session {
  stopped: boolean;
  tick: Worker;
  parser: Parser;
}

function Watcher({ config }: { config: WatcherConfig }) {
  const m = (key: WatcherMessage, values?: Record<string, string | number>) =>
    format(config.messages[key], values);
  const [view, setView] = useState<View>({ kind: 'idle' });
  const [note, setNote] = useState<string | null>(null);
  const session = useRef<Session | null>(null);
  const times = new Intl.DateTimeFormat(document.documentElement.lang || 'fr', {
    timeStyle: 'medium',
  });

  const stop = () => {
    const current = session.current;
    session.current = null;
    if (!current) return;
    current.stopped = true;
    current.tick.terminate();
    void current.parser.close();
  };
  useEffect(() => stop, []);

  const begin = (): Session => {
    stop();
    setNote(null);
    const started: Session = {
      stopped: false,
      tick: new Worker(config.tick),
      parser: browserParser(
        { title: 'r6', version: config.parser.version },
        () => new Worker(config.parser.worker),
        { wasm: config.parser.wasm },
      ),
    };
    session.current = started;
    return started;
  };

  /** The round's JSON, or null for a file that is no round. */
  const read = async (current: Session, file: File): Promise<unknown> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!acceptsR6(file.name, bytes.subarray(0, R6_HEAD_BYTES))) return null;
    const outcome = await current.parser.parse(bytes);
    return outcome.ok ? (JSON.parse(outcome.json) as unknown) : null;
  };

  /** Sent, refused for now, or a reason to stop: another parser build. */
  const send = async (round: unknown, file: File, simulated: boolean) => {
    const response = await fetch('/api/broadcast/rounds', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': config.csrf },
      body: JSON.stringify({
        matchId: config.matchId,
        scope: config.scope,
        parser: config.parser.version,
        round,
        written_at: simulated ? null : file.lastModified,
        sent_at: simulated ? null : Date.now(),
        simulated,
      }),
    });
    if (response.ok) return 'sent';
    const body = (await response.json().catch(() => ({}))) as { error?: unknown };
    const error = typeof body.error === 'string' ? body.error : '';
    if (error === 'parser_version') return 'stop';
    setNote(
      error === 'events_off' || error === 'not_on_air' || error === 'no_rehearsal'
        ? m(`refused.${error}`)
        : m('refused.other'),
    );
    return 'refused';
  };

  const watch = async () => {
    const pick = folderPicker();
    if (!pick) return;
    let root: FolderEntry;
    try {
      root = await pick({ id: 'match-replay', mode: 'read' });
    } catch {
      return; // The picker was closed.
    }
    const current = begin();
    let state: RoundWatch = startWatch(await listed(await lookAt(root)));
    let sent = 0;
    let busy = false;
    setView({ kind: 'watching', folder: root.name, sent, last: null });
    current.tick.onmessage = () => {
      if (busy || current.stopped) return;
      busy = true;
      void (async () => {
        try {
          const files = await lookAt(root);
          const next = readyRounds(state, await listed(files));
          state = next.watch;
          for (const ready of next.ready) {
            const entry = files.get(ready.path);
            if (!entry || current.stopped) continue;
            const file = await entry.getFile();
            const round = await read(current, file);
            if (round === null) {
              setNote(m('unreadable', { name: file.name }));
              continue;
            }
            const outcome = await send(round, file, false);
            if (outcome === 'stop') {
              stop();
              setNote(m('parserChanged'));
              setView({ kind: 'idle' });
              return;
            }
            if (outcome === 'sent') {
              sent += 1;
              setNote(null);
              setView({ kind: 'watching', folder: root.name, sent, last: Date.now() });
            }
          }
        } catch {
          // A file moved or still locked by the game: the next look tries again.
        } finally {
          busy = false;
        }
      })();
    };
  };

  const simulate = async () => {
    const pick = folderPicker();
    if (!pick) return;
    let root: FolderEntry;
    try {
      root = await pick({ id: 'match-replay-past', mode: 'read' });
    } catch {
      return;
    }
    const current = begin();
    const files = [...(await lookAt(root))]
      .filter(([path]) => path.startsWith(`${root.name}/`))
      .sort(([x], [y]) => x.localeCompare(y, 'en', { numeric: true }));
    if (files.length === 0) {
      stop();
      setNote(m('noRounds'));
      return;
    }
    setView({ kind: 'simulating', folder: root.name, sent: 0, total: files.length });
    const rounds: { round: unknown; file: File }[] = [];
    for (const [, entry] of files) {
      const file = await entry.getFile();
      const round = await read(current, file);
      if (round === null) setNote(m('unreadable', { name: file.name }));
      else rounds.push({ round, file });
      if (current.stopped) return;
    }
    const at = simulationTimes(
      rounds.map(({ round }) => r6RoundEnd(round)),
      Date.now(),
    );
    let next = 0;
    let busy = false;
    const due = async () => {
      while (next < rounds.length && (at[next] ?? 0) <= Date.now() && !current.stopped) {
        const entry = rounds[next];
        next += 1;
        if (!entry) continue;
        const outcome = await send(entry.round, entry.file, true);
        if (outcome === 'stop') {
          stop();
          setNote(m('parserChanged'));
          setView({ kind: 'idle' });
          return;
        }
        setView({ kind: 'simulating', folder: root.name, sent: next, total: rounds.length });
      }
      if (next >= rounds.length) {
        stop();
        setView({ kind: 'simulated', folder: root.name });
      }
    };
    current.tick.onmessage = () => {
      if (busy || current.stopped) return;
      busy = true;
      void due().finally(() => {
        busy = false;
      });
    };
    void due();
  };

  if (!folderPicker()) return <p class="muted">{m('unsupported')}</p>;
  const stopButton = (
    <button
      type="button"
      class="danger"
      onClick={() => {
        stop();
        setView({ kind: 'idle' });
      }}
    >
      {m('stop')}
    </button>
  );
  return (
    <div class="stream-watcher-body">
      {view.kind === 'watching' && (
        <p>
          <strong>{m('watching', { folder: view.folder, n: view.sent })}</strong>
          {view.last !== null && <> {m('lastRound', { time: times.format(view.last) })}</>}
        </p>
      )}
      {view.kind === 'simulating' && (
        <p>
          <strong>
            {m('simulating', { folder: view.folder, n: view.sent, total: view.total })}
          </strong>
        </p>
      )}
      {view.kind === 'simulated' && (
        <p>
          <strong>{m('simulated', { folder: view.folder })}</strong>
        </p>
      )}
      {note !== null && <p class="flash error">{note}</p>}
      {view.kind === 'watching' || view.kind === 'simulating' ? (
        <p>{stopButton}</p>
      ) : (
        <>
          <p>
            <button type="button" onClick={() => void watch()}>
              {m('pick')}
            </button>
          </p>
          <p class="muted broadcast-hint">{m('pickHelp')}</p>
          <p>
            <button type="button" class="btn btn-s" onClick={() => void simulate()}>
              {m('simulate')}
            </button>
          </p>
          <p class="muted broadcast-hint">{m('simulateHelp')}</p>
        </>
      )}
    </div>
  );
}

const root = document.getElementById('stream-watcher');
const parsed = watcherConfigSchema.safeParse(JSON.parse(root?.dataset.config ?? 'null'));
if (root && parsed.success) render(<Watcher config={parsed.data} />, root);
