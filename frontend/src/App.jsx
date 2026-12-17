

import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { BrowserRouter as Router, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { AuthProvider, API_BASE } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import { Skeleton, SkeletonCard } from './components/Skeleton';
import { normaliseArticle } from './content/insights';
// fonts.css first: the @font-face rules should be in the bundle before any
// component references a family, so the preloads in index.html and the first
// paint are asking for the same files.
import './fonts.css';
// Self-hosted Bootstrap Icons subset; was a jsdelivr <link>. Loaded before the
// layout stylesheets so nothing overrides the ::before content rules.
import './icons.css';
import './style.css';
import './styles/site.css';

const Home = lazy(() => import('./pages/Home'));
const About = lazy(() => import('./pages/About'));
const WhatWeDo = lazy(() => import('./pages/WhatWeDo'));
const Projects = lazy(() => import('./pages/Projects'));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail'));
const Initiatives = lazy(() => import('./pages/Initiatives'));
const Insights = lazy(() => import('./pages/Insights'));
const NewsDetail = lazy(() => import('./pages/NewsDetail'));
const InsightDetail = lazy(() => import('./pages/InsightDetail'));
const Partners = lazy(() => import('./pages/Partners'));
const Leadership = lazy(() => import('./pages/Leadership'));
const TeamProfile = lazy(() => import('./pages/TeamProfile'));
const Resources = lazy(() => import('./pages/Resources'));
const PartnerWithUs = lazy(() => import('./pages/PartnerWithUs'));
const Careers = lazy(() => import('./pages/Careers'));
const CareerDetail = lazy(() => import('./pages/CareerDetail'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Terms = lazy(() => import('./pages/Terms'));
const Accessibility = lazy(() => import('./pages/Accessibility'));
const NotFound = lazy(() => import('./pages/NotFound'));

const Login = lazy(() => import('./pages/admin/Login'));

const Dashboard = lazy(() =>
  import('./pages/admin/Dashboard').then((m) => ({ default: m.Dashboard }))
);
const HeroesAdmin = lazy(() => import('./pages/admin/Heroes'));
const NewsAdmin = lazy(() => import('./pages/admin/NewsAdmin'));
const PartnersAdmin = lazy(() => import('./pages/admin/PartnersAdmin'));
const TeamAdmin = lazy(() => import('./pages/admin/TeamAdmin'));
const CareersAdmin = lazy(() => import('./pages/admin/CareersAdmin'));
const ResourcesAdmin = lazy(() => import('./pages/admin/ResourcesAdmin'));
const JobApplications = lazy(() => import('./pages/admin/JobApplications'));
const ContactAdmin = lazy(() => import('./pages/admin/ContactAdmin'));
const CmsCareerPageAdmin = lazy(() => import('./pages/admin/CmsCareerPageAdmin'));

const ErpWorkspace = lazy(() => import('./pages/erp/ErpWorkspace'));
const ErpApprovals = lazy(() => import('./pages/erp/ErpApprovals'));
const ErpDocuments = lazy(() => import('./pages/erp/ErpDocuments'));
const ErpNotifications = lazy(() => import('./pages/erp/ErpNotifications'));
const GlobalSearch = lazy(() => import('./pages/erp/GlobalSearch'));
const ErpTwoFactor = lazy(() => import('./pages/erp/ErpTwoFactor'));
const SystemUsers = lazy(() => import('./pages/erp/SystemUsers'));
const SystemRoles = lazy(() => import('./pages/erp/SystemRoles'));
const SystemModules = lazy(() => import('./pages/erp/SystemModules'));
const ApprovalWorkflows = lazy(() => import('./pages/erp/ApprovalWorkflows'));
const ErpReports = lazy(() => import('./pages/erp/ErpReports'));
const SystemAudit = lazy(() => import('./pages/erp/SystemAudit'));
const SystemSettings = lazy(() => import('./pages/erp/SystemSettings'));
const AccountProfile = lazy(() => import('./pages/erp/AccountProfile'));
const AccountPassword = lazy(() => import('./pages/erp/AccountPassword'));
const ErpGrants = lazy(() => import('./pages/erp/ErpGrants'));
const ErpTravel = lazy(() => import('./pages/erp/ErpTravel'));
const ErpBtor = lazy(() => import('./pages/erp/ErpBtor'));
const ErpProcurement = lazy(() => import('./pages/erp/ErpProcurement'));
const ErpSuppliers = lazy(() => import('./pages/erp/ErpSuppliers'));
const ErpInvoices = lazy(() => import('./pages/erp/ErpInvoices'));
const ErpPayments = lazy(() => import('./pages/erp/ErpPayments'));
const ErpPayroll = lazy(() => import('./pages/erp/ErpPayroll'));
const ErpIncomeExpenses = lazy(() => import('./pages/erp/ErpIncomeExpenses'));
const ErpReconciliation = lazy(() => import('./pages/erp/ErpReconciliation'));
const RegisteredModuleLanding = lazy(() => import('./pages/erp/RegisteredModuleLanding'));

/** Fallback while a route chunk downloads. */
function RouteFallback() {
  return (
    <div className="route-loading" aria-busy="true">
      <span className="sr-only">Loading page…</span>
      <div className="wrap">
        <Skeleton width="220px" height="1.6rem" className="skeleton-block" />
        <div className="grid-3" style={{ marginTop: '32px' }}>
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    </div>
  );
}

/** Announce client-side navigations to screen readers. */
function RouteAnnouncer() {
  const location = useLocation();
  const [message, setMessage] = useState('');
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = window.setTimeout(() => setMessage(document.title), 120);
    return () => window.clearTimeout(id);
  }, [location.pathname]);

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  );
}

/**
 * Maps the legacy `/news?article=<id>` URL onto the new indexable
 * `/insights/<slug>` path so previously shared links keep working.
 */
function NewsRedirect() {
  const location = useLocation();
  const [target, setTarget] = useState(null);

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('article');
    if (!id) {
      setTarget('/insights');
      return;
    }
    let cancelled = false;
    fetch(`${API_BASE}/api/news`)
      .then((r) => r.json())
      .then((all) => {
        if (cancelled) return;
        const match = Array.isArray(all)
          ? all.find((n) => String(n.id) === String(id))
          : null;
        setTarget(match ? `/insights/${normaliseArticle(match).slug}` : '/insights');
      })
      .catch(() => {
        if (!cancelled) setTarget('/insights');
      });
    return () => {
      cancelled = true;
    };
  }, [location.search]);

  if (!target) return <RouteFallback />;
  return <Navigate to={target} replace />;
}

/**
 * `/contact` was renamed to `/partner-with-us`. Redirect permanently, but keep
 * the fragment so the deep links the header, footer and CTAs used to publish
 * (`/contact#contact-form`, `/contact#contact-details`) still land on the right
 * section of the new page.
 */
function ContactRedirect() {
  const { hash } = useLocation();
  return <Navigate to={`/partner-with-us${hash}`} replace />;
}

/** Backward-compatible redirect from legacy /admin/* URLs into the unified ERP CMS module. */
function LegacyAdminRedirect() {
  const { splat } = useParams();
  if (!splat) return <Navigate to="/erp/cms" replace />;
  if (splat === 'login') return <Navigate to="/erp/login" replace />;
  return <Navigate to={`/erp/cms/${splat}`} replace />;
}

function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <RouteAnnouncer />
      <Routes>
        {/* ---------- Public ---------- */}
        <Route path="/" element={<Home />} />
        <Route path="/about" element={<About />} />
        <Route path="/leadership" element={<Leadership />} />
        <Route path="/leadership/:id" element={<TeamProfile />} />
        <Route path="/what-we-do" element={<WhatWeDo />} />
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/:slug" element={<ProjectDetail />} />
        <Route path="/initiatives" element={<Initiatives />} />
        <Route path="/insights" element={<Insights />} />
        <Route path="/insights/:slug" element={<InsightDetail />} />
        <Route path="/news/:slug" element={<NewsDetail />} />
        <Route path="/partners" element={<Partners />} />
        <Route path="/resources" element={<Resources />} />
        <Route path="/partner-with-us" element={<PartnerWithUs />} />
        <Route path="/careers" element={<Careers />} />
        <Route path="/careers/:id" element={<CareerDetail />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/accessibility" element={<Accessibility />} />

        {/* Legacy news URLs, permanently redirected */}
        <Route path="/news" element={<NewsRedirect />} />
        <Route path="/news/*" element={<NewsRedirect />} />

        {/* The old Contact page became Partner With Us; keep the URL alive and
            preserve any #contact-form / #contact-details deep link. */}
        <Route path="/contact" element={<ContactRedirect />} />
        <Route path="/contact-us" element={<ContactRedirect />} />
        <Route path="/get-in-touch" element={<ContactRedirect />} />
        <Route path="/reach-us" element={<ContactRedirect />} />

        {/* ---------- Unified CGP ERP (including integrated CMS module) ---------- */}
        <Route path="/erp/login" element={<Login />} />
        <Route path="/erp" element={<ProtectedRoute><ErpWorkspace /></ProtectedRoute>} />
        <Route path="/erp/approvals" element={<ProtectedRoute moduleCode="erp_approvals"><ErpApprovals /></ProtectedRoute>} />
        <Route path="/erp/documents" element={<ProtectedRoute moduleCode="erp_documents"><ErpDocuments /></ProtectedRoute>} />
        <Route path="/erp/notifications" element={<ProtectedRoute moduleCode="erp_notifications"><ErpNotifications /></ProtectedRoute>} />
        <Route path="/erp/search" element={<ProtectedRoute moduleCode="erp_search"><GlobalSearch /></ProtectedRoute>} />
        <Route path="/erp/security/2fa" element={<ProtectedRoute><ErpTwoFactor /></ProtectedRoute>} />

        {/* Account */}
        <Route path="/erp/account/profile" element={<ProtectedRoute><AccountProfile /></ProtectedRoute>} />
        <Route path="/erp/account/password" element={<ProtectedRoute><AccountPassword /></ProtectedRoute>} />

        {/* Integrated CMS Module inside ERP */}
        <Route path="/erp/cms" element={<ProtectedRoute moduleCode="cms"><Dashboard /></ProtectedRoute>} />
        <Route path="/erp/cms/heroes" element={<ProtectedRoute moduleCode="cms" sectionCode="heroes"><HeroesAdmin /></ProtectedRoute>} />
        <Route path="/erp/cms/news" element={<ProtectedRoute moduleCode="cms" sectionCode="news"><NewsAdmin /></ProtectedRoute>} />
        <Route path="/erp/cms/partners" element={<ProtectedRoute moduleCode="cms" sectionCode="partners"><PartnersAdmin /></ProtectedRoute>} />
        <Route path="/erp/cms/team" element={<ProtectedRoute moduleCode="cms" sectionCode="leadership_team"><TeamAdmin /></ProtectedRoute>} />
        <Route path="/erp/cms/careers-jobs" element={<ProtectedRoute anyOf={[['cms', 'view', 'careers_jobs'], ['cms', 'view', 'job_adverts']]}><JobApplications /></ProtectedRoute>} />
        <Route path="/erp/cms/career" element={<ProtectedRoute moduleCode="cms" sectionCode="career"><CmsCareerPageAdmin /></ProtectedRoute>} />
        <Route path="/erp/cms/job-adverts" element={<ProtectedRoute moduleCode="cms" sectionCode="job_adverts"><CareersAdmin /></ProtectedRoute>} />
        <Route path="/erp/cms/careers" element={<Navigate to="/erp/cms/job-adverts" replace />} />
        <Route path="/erp/cms/resources" element={<ProtectedRoute moduleCode="cms" sectionCode="resources"><ResourcesAdmin /></ProtectedRoute>} />
        <Route path="/erp/cms/job-applications" element={<ProtectedRoute anyOf={[['cms', 'view', 'careers_jobs'], ['cms', 'view', 'job_adverts']]}><JobApplications /></ProtectedRoute>} />
        <Route path="/erp/cms/enquiries" element={<ProtectedRoute moduleCode="cms" sectionCode="careers_jobs"><ContactAdmin /></ProtectedRoute>} />

        {/* System Administration */}
        <Route path="/erp/system/users" element={<ProtectedRoute moduleCode="sys_users"><SystemUsers /></ProtectedRoute>} />
        <Route path="/erp/system/roles" element={<ProtectedRoute moduleCode="sys_roles"><SystemRoles /></ProtectedRoute>} />
        <Route path="/erp/system/modules" element={<ProtectedRoute moduleCode="sys_modules"><SystemModules /></ProtectedRoute>} />
        <Route path="/erp/system/approval-workflows" element={<ProtectedRoute anyOf={[['sys_approval_workflows', 'view'], ['m11_system_settings', 'view']]}><ApprovalWorkflows /></ProtectedRoute>} />
        <Route path="/erp/system/audit" element={<ProtectedRoute moduleCode="m10_audit_log"><SystemAudit /></ProtectedRoute>} />
        <Route path="/erp/system/settings" element={<ProtectedRoute moduleCode="m11_system_settings"><SystemSettings /></ProtectedRoute>} />

        {/* Reporting & Operational Modules (M1–M8 Live Operational Pages) */}
        <Route path="/erp/reports" element={<ProtectedRoute moduleCode="m9_reports_dashboards"><ErpReports /></ProtectedRoute>} />
        <Route path="/erp/grants" element={<ProtectedRoute moduleCode="m1_grants_projects_budgets"><ErpGrants /></ProtectedRoute>} />
        <Route path="/erp/travel" element={<ProtectedRoute moduleCode="m2_travel_requisitions"><ErpTravel /></ProtectedRoute>} />
        <Route path="/erp/btor" element={<ProtectedRoute moduleCode="m3_btor"><ErpBtor /></ProtectedRoute>} />
        <Route path="/erp/procurement" element={<ProtectedRoute moduleCode="m4_procurement"><ErpProcurement /></ProtectedRoute>} />
        <Route path="/erp/suppliers" element={<ProtectedRoute moduleCode="m5_suppliers"><ErpSuppliers /></ProtectedRoute>} />
        <Route path="/erp/invoices" element={<ProtectedRoute moduleCode="m6_invoices"><ErpInvoices /></ProtectedRoute>} />
        <Route path="/erp/payments" element={<ProtectedRoute moduleCode="m7_payments"><ErpPayments /></ProtectedRoute>} />
        <Route path="/erp/payroll" element={<ProtectedRoute moduleCode="future_payroll"><ErpPayroll /></ProtectedRoute>} />
        <Route path="/erp/income-expenses" element={<ProtectedRoute moduleCode="m12_income_expenses"><ErpIncomeExpenses /></ProtectedRoute>} />
        <Route path="/erp/bank-reconciliation" element={<ProtectedRoute moduleCode="m8_bank_reconciliation"><ErpReconciliation /></ProtectedRoute>} />
        <Route path="/erp/*" element={<ProtectedRoute><RegisteredModuleLanding moduleCode="erp_workspace" moduleName="Module View" /></ProtectedRoute>} />

        {/* Controlled backward-compatible redirects for legacy /admin/* URLs */}
        <Route path="/admin" element={<Navigate to="/erp/cms" replace />} />
        <Route path="/admin/:splat/*" element={<LegacyAdminRedirect />} />
        <Route path="/admin/:splat" element={<LegacyAdminRedirect />} />

        {/* ---------- 404 ---------- */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}

function App() {
  return (
    <AuthProvider>
      <Router>
        <AppRoutes />
      </Router>
    </AuthProvider>
  );
}

export default App;
