// Lets `node --test` import the app's TypeScript modules, which use
// extensionless relative imports the way the bundler expects.
import { register } from "node:module";

register("./test-resolve.mjs", import.meta.url);
