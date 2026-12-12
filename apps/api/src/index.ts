import { createApp } from "./app.js";
import { loadServerConfig } from "./config/env.js";

const config = loadServerConfig();
const app = createApp();

app.listen(config.port, () => {
  console.log(`API server listening on port ${config.port}`);
});
