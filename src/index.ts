import "dotenv/config";
import { loadConfig } from "./config.js";
import { start } from "./http.js";

start(loadConfig(process.env));
