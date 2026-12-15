// The Content-Security-Policy of the website's pages (design doc section 13): scripts, styles
// and connections from this site only. The replay uploader adds what it needs: WebAssembly for
// the parser, and the R2 address its raw files are sent to.

export interface PolicyExtras {
  /** `'wasm-unsafe-eval'`: the parser is WebAssembly, compiled in the page's Web Worker. */
  wasm?: boolean;
  /** Origins the page may send requests to, beyond this site. */
  connect?: readonly string[];
  /** Origins allowed for the webcam windows on OBS overlay pages. */
  frameSrc?: readonly string[];
  /** Origins videos may come from, beyond this site: the storage, for the maps' cinematics. */
  mediaSrc?: readonly string[];
}

export function contentSecurityPolicy(extras: PolicyExtras = {}): string {
  return [
    "default-src 'self'",
    `script-src 'self'${extras.wasm ? " 'wasm-unsafe-eval'" : ''}`,
    // Inline style attributes carry team colours.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    ...(extras.connect && extras.connect.length > 0
      ? [`connect-src 'self' ${extras.connect.join(' ')}`]
      : []),
    ...(extras.frameSrc && extras.frameSrc.length > 0
      ? [`frame-src ${extras.frameSrc.join(' ')}`]
      : []),
    ...(extras.mediaSrc && extras.mediaSrc.length > 0
      ? [`media-src 'self' ${extras.mediaSrc.join(' ')}`]
      : []),
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ');
}
