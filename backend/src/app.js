import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

// Route imports
import healthRoutes from './routes/health.routes.js';
import authRoutes from './routes/auth.routes.js';
import riskAssessmentRoutes from './routes/riskAssessment.routes.js';
import mapRoutes from './routes/map.routes.js';
import citizenReportRoutes from './routes/citizenReport.routes.js';
import assistanceRequestRoutes from './routes/assistanceRequest.routes.js';
import governmentRoutes from './routes/government.routes.js';
import floodRoutes from './routes/flood.routes.js';

// Middleware imports
import errorHandler from './middleware/errorHandler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const app = express();

const configuredOrigins = (process.env.CLIENT_URL || 'http://localhost:5173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const DEV_LOCAL_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:5175',
  'http://127.0.0.1:5175',
]);

// Global Middleware
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (configuredOrigins.includes(origin)) return callback(null, true);
      if (process.env.NODE_ENV !== 'production' && DEV_LOCAL_ORIGINS.has(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));

// API Route Endpoints
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);                   // Phase 3: Auth & RBAC
app.use('/api/assessment', riskAssessmentRoutes);   // Module 1: AI Disaster Risk Assessment
app.use('/api/map', mapRoutes);                     // Module 2: Interactive Disaster Map
app.use('/api/reports', citizenReportRoutes);       // Module 3: Citizen Reporting
app.use('/api/assistance-requests', assistanceRequestRoutes); // Citizen Assistance Requests
app.use('/api/dashboard', governmentRoutes);        // Module 4: Government Dashboard
app.use('/api/flood', floodRoutes);                 // Phase 4: AI Flood Prediction Gateway

// 404 Route Handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint Not Found',
    path: req.originalUrl,
  });
});

// Centralized Error Handling Middleware
app.use(errorHandler);

export default app;
