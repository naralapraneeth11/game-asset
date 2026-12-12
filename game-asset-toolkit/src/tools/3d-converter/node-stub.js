// Stands in for node:fs and node:path inside glTF-Transform's NodeIO, and for
// "module" in the Basis encoder's glue, which browser code never calls. See
// next.config.ts.
const unavailable = {};
export default unavailable;
