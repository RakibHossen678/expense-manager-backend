import express from 'express';
import compression from 'compression';
import { env } from './config/env.js';
import { validateInputShape } from './helper/utils/inputSecurity.js';

import { corsMiddleware } from './middlewares/cors.js';
import { securityHeaders } from './middlewares/securityHeaders.js';
import { requestLogger } from './middlewares/requestLogger.js';
import { apiRateLimiter } from './middlewares/rateLimiter.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import apiRoutes from './routes/index.js';

const app = express();

app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'Expense Manager API is running',
    health: '/api/health',
  });
});

// Trust only the explicitly configured proxy topology; direct deployments trust no forwarded IPs.
app.set('trust proxy', /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY || false);

// Security headers, tuned for a JSON API
app.use(securityHeaders);

// CORS
app.use(corsMiddleware);

// Gzip compression — meaningful win on mobile networks
app.use(compression());

// Request logging
app.use(requestLogger);

// Limit request cost before parsing small financial payloads.
app.use('/api', apiRateLimiter);
app.put('/api/vault', express.json({ limit: '710kb', inflate: false }));
app.use(express.json({ limit: '32kb', inflate: false }));
app.use(express.urlencoded({ extended: false, limit: '32kb', parameterLimit: 50, inflate: false }));

// Reject database operators and ambiguous input before validation and routing.
app.use('/api', validateInputShape);

// API routes
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); }, apiRoutes);

// 404 handler — must come after all routes
app.use(notFoundHandler);

// Centralized error handler — must be registered last
app.use(errorHandler);

export default app;
