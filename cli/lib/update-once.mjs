// Run once outside the terminal. Manual "ud update" reports failures interactively.
import {upgrade} from "./auto-update.mjs";

try { await upgrade({background:true}); }
catch { process.exitCode = 1; }
