const express = require('express');
const db = require('../../db');
const { requireErpAuth, requireCmsSectionPermission, hasPermission } = require('../../middleware/erpAuth');
const { logAudit } = require('../../services/auditService');

const DEFAULT_CAREER_PAGE = {
  headline: 'Careers at CGHPI',
  intro: 'Join our multidisciplinary team advancing epidemic intelligence, One Health, and resilient public health systems across Africa.',
  culture_heading: 'Working at CGHPI',
  culture_body: 'We bring together epidemiologists, data scientists, policy specialists, and operational leaders in Nairobi and partner field sites.',
  recruitment_note: 'CGHPI does not charge any fee at any stage of its recruitment process. All vacancies are published through this official portal.',
  benefits: ['Collaborative multidisciplinary research teams', 'Impactful public health & epidemic intelligence programmes', 'Field & regional health partnerships across Africa'],
  status: 'published',
};

async function readCareerPageMeta() {
  const raw = await db.getMeta('cms_career_page');
  if (!raw) return { ...DEFAULT_CAREER_PAGE };
  try {
    return { ...DEFAULT_CAREER_PAGE, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CAREER_PAGE };
  }
}

const publicRouter = express.Router();
publicRouter.get('/career-page', async (_req, res, next) => {
  try {
    const data = await readCareerPageMeta();
    if (data.status === 'draft') {
      return res.json({ ...DEFAULT_CAREER_PAGE, status: 'published' });
    }
    res.json(data);
  } catch (e) { next(e); }
});

const erpRouter = express.Router();
erpRouter.use(requireErpAuth());

erpRouter.get('/career-page', requireCmsSectionPermission('career', 'view'), async (_req, res, next) => {
  try {
    const [content, openAdverts, applications] = await Promise.all([
      readCareerPageMeta(),
      db.get('SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE published = 1)::int AS published FROM jobs').then((r) => r || { total: 0, published: 0 }),
      db.get('SELECT COUNT(*)::int AS total FROM job_applications').then((r) => r?.total || 0),
    ]);
    res.json({ content, stats: { openAdverts, applications } });
  } catch (e) { next(e); }
});

erpRouter.put('/career-page', requireCmsSectionPermission('career', 'edit'), async (req, res, next) => {
  try {
    const prev = await readCareerPageMeta();
    const b = req.body || {};
    const nextStatus = b.status === 'draft' ? 'draft' : 'published';
    if (nextStatus !== prev.status && nextStatus === 'published' && !hasPermission(req.permissions, 'cms', 'publish')) {
      return res.status(403).json({ error: 'Forbidden: missing "publish" permission for CMS Career section.' });
    }
    const headline = String(b.headline || '').trim();
    if (!headline) return res.status(400).json({ error: 'Headline is required.' });

    const nextContent = {
      headline,
      intro: String(b.intro || '').trim(),
      culture_heading: String(b.culture_heading || '').trim(),
      culture_body: String(b.culture_body || '').trim(),
      recruitment_note: String(b.recruitment_note || '').trim(),
      benefits: Array.isArray(b.benefits) ? b.benefits.map((s) => String(s).trim()).filter(Boolean) : prev.benefits,
      status: nextStatus,
      updated_at: new Date().toISOString(),
    };

    await db.setMeta('cms_career_page', JSON.stringify(nextContent));
    await logAudit(db, {
      actor: req.erpUser,
      req,
      moduleCode: 'cms',
      moduleSection: 'career',
      recordType: 'cms_career_page',
      recordNumber: 'cms_career_page',
      action: 'update',
      previousValues: prev,
      newValues: nextContent,
    });
    res.json({ content: nextContent });
  } catch (e) { next(e); }
});

module.exports = { publicRouter, erpRouter };
