const express = require('express');
const cors = require('cors');
require('express-async-errors');
const { errorHandler, notFound } = require('./middleware/errorMiddleware');

const app = express();

// Middleware
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Basic health check routes
app.get('/', (req, res) => {
  res.json({ message: 'BlueOps API is running...' });
});

app.get('/api/health', (req, res) => {
  res.json({ success: true, message: 'OK', data: { status: 'ok' } });
});

// Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/projects', require('./routes/projectRoutes'));
app.use('/api/runner', require('./routes/runnerRoutes'));

// Error Handling Middleware
app.use(notFound);
app.use(errorHandler);

module.exports = app;
