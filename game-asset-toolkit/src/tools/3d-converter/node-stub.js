// Stands in for node:fs and node:path inside glTF-Transform's NodeIO, which
// browser code never calls. See next.config.ts.
const unavailable = {};
export default unavailable;
