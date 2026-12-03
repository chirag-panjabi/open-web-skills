#!/usr/bin/env node
import { runStdioMcpServer } from "../src/mcp.ts";

runStdioMcpServer().then((code) => {
  process.exitCode = code;
});
