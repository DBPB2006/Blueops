const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const app = require('./app');
const { connectDB, disconnectDB } = require('./config/db');
const defaultDeploymentService = require('./services/DeploymentService');
const { createWebSocketHub } = require('./services/WebSocketHub');

const PORT = process.env.PORT || 6700;

async function startServer() {
  await connectDB();

  const server = app.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
  });

  const wsHub = createWebSocketHub({
    deploymentService: defaultDeploymentService
  });
  wsHub.attach(server);

  const shutdown = async () => {
    await wsHub.close();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();
