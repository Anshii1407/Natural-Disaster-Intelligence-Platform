import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import AppLayout from './components/layout/AppLayout';
import RiskAssessmentPage from './pages/RiskAssessmentPage';
import DisasterMapPage from './pages/DisasterMapPage';
import CitizenReportingPage from './pages/CitizenReportingPage';
import GovernmentDashboardPage from './pages/GovernmentDashboardPage';
import FloodPredictionPage from './pages/FloodPredictionPage';
import CitizenHomePage from './pages/citizen/CitizenHomePage';
import CitizenAlertsPage from './pages/citizen/CitizenAlertsPage';
import CitizenSosPage from './pages/citizen/CitizenSosPage';
import CitizenSafetyPage from './pages/citizen/CitizenSafetyPage';
import CitizenAssistancePage from './pages/citizen/CitizenAssistancePage';
import CitizenRequestsPage from './pages/citizen/CitizenRequestsPage';
import GovMonitoringPage from './pages/government/GovMonitoringPage';
import GovAlertsPage from './pages/government/GovAlertsPage';
import GovIncidentsPage from './pages/government/GovIncidentsPage';
import GovResourcesPage from './pages/government/GovResourcesPage';
import GovAssistanceRequestsPage from './pages/government/GovAssistanceRequestsPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import ForgotPasswordPage from './pages/ForgotPasswordPage';
import ResetPasswordPage from './pages/ResetPasswordPage';
import NotFoundPage from './pages/NotFoundPage';
import ProtectedRoute from './components/common/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<AppLayout />}>
            {/* Original 4 Core Modules */}
            <Route index element={<Navigate to="/assessment" replace />} />
            <Route
              path="assessment"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <RiskAssessmentPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="map"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <DisasterMapPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="report"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <CitizenReportingPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="dashboard"
              element={
                <ProtectedRoute requiredRole="ADMIN">
                  <GovernmentDashboardPage />
                </ProtectedRoute>
              }
            />

            {/* Additional Citizen Utilities */}
            <Route
              path="citizen/home"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <CitizenHomePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="citizen/alerts"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <CitizenAlertsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="citizen/sos"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <CitizenSosPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="citizen/safety"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <CitizenSafetyPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="citizen/assistance"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <CitizenAssistancePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="citizen/requests"
              element={
                <ProtectedRoute allowedRoles={['CITIZEN', 'ADMIN']}>
                  <CitizenRequestsPage />
                </ProtectedRoute>
              }
            />

            {/* Government Operations Sub-Views (Strictly ADMIN Protected) */}
            <Route
              path="flood-prediction"
              element={
                <ProtectedRoute requiredRole="ADMIN">
                  <FloodPredictionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="gov/monitoring"
              element={
                <ProtectedRoute requiredRole="ADMIN">
                  <GovMonitoringPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="gov/alerts"
              element={
                <ProtectedRoute requiredRole="ADMIN">
                  <GovAlertsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="gov/incidents"
              element={
                <ProtectedRoute requiredRole="ADMIN">
                  <GovIncidentsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="gov/resources"
              element={
                <ProtectedRoute requiredRole="ADMIN">
                  <GovResourcesPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="gov/assistance-requests"
              element={
                <ProtectedRoute requiredRole="ADMIN">
                  <GovAssistanceRequestsPage />
                </ProtectedRoute>
              }
            />

            <Route path="login" element={<LoginPage />} />
            <Route path="register" element={<RegisterPage />} />
            <Route path="forgot-password" element={<ForgotPasswordPage />} />
            <Route path="reset-password" element={<ResetPasswordPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
