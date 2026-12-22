#!/usr/bin/env node
import process from "node:process";
import { run } from "../lib/client.mjs";

process.exitCode = await run(process.argv.slice(2), process.env);
