import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { AuthProvider, RequireStaff } from './auth';
import { AdminLayout } from './pages/AdminLayout';
import { AdminPad } from './pages/AdminPad';
import { AdminPads } from './pages/AdminPads';
import { AdminProblems } from './pages/AdminProblems';
import { CandidatePad } from './pages/CandidatePad';
import { Login } from './pages/Login';
import { PadReview } from './pages/PadReview';
import { ProblemEditor } from './pages/ProblemEditor';
import { Users } from './pages/Users';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Navigate to="/admin" replace />} />
        {/* Candidate pages are authenticated only by the secret link; no admin session involved. */}
        <Route path="/pad/:token" element={<CandidatePad />} />
        <Route element={<AuthProvider><Outlet /></AuthProvider>}>
          <Route path="/login" element={<Login />} />
          <Route path="/admin/pads/:id" element={<RequireStaff><AdminPad /></RequireStaff>} />
          <Route path="/admin" element={<RequireStaff><AdminLayout /></RequireStaff>}>
            <Route index element={<AdminPads />} />
            <Route path="pads/:id/review" element={<PadReview />} />
            <Route path="problems" element={<AdminProblems />} />
            <Route path="problems/:id" element={<ProblemEditor />} />
            <Route path="users" element={<RequireStaff role="admin"><Users /></RequireStaff>} />
          </Route>
        </Route>
        <Route path="*" element={<div className="center-page muted">Page not found</div>} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
