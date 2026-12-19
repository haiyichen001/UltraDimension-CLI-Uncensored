// Run once outside the terminal. Manual "ud update" reports failures interactively.
import {upgrade} from "./auto-update.mjs";

try { await upgrade({background:true, dev:process.env.UD_DEV_UPDATE==="1"}); }
catch { process.exitCode = 1; }
