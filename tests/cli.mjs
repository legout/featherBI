// Run the repository's locked Python CLI from the caller's chosen working directory.
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
export const cliCommand = "uv";
export const cliArgs = args => ["run", "--locked", "--project", root, "featherbi", ...args];
