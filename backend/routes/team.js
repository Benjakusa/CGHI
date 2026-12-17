const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const { requireModulePermission } = require('../middleware/erpAuth');
const { logAudit } = require('../services/auditService');

const router = express.Router();
const now = () => new Date().toISOString();
const selectPublic = `SELECT id,name,role,biography,image_url,email,phone,social_links,sort_order,created_at,updated_at FROM team_members WHERE published=1 ORDER BY sort_order,id`;
function present(row) {
  if (!row) return row;
  let socialLinks = [];
  try { socialLinks = JSON.parse(row.social_links || '[]'); } catch (_) { socialLinks = []; }
  return { ...row, social_links: socialLinks };
}
function validate(body) {
  if (!body.name?.trim() || !body.role?.trim()) return 'Name and role are required.';
  if (body.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return 'Enter a valid email address.';
  const links = Array.isArray(body.social_links) ? body.social_links : [];
  for (const link of links) {
    try { if (link.url && !['http:', 'https:'].includes(new URL(link.url).protocol)) throw new Error(); }
    catch (_) { return 'Social links must be valid HTTP or HTTPS URLs.'; }
  }
  return null;
}
function values(body) {
  return [
    body.name.trim(),
    body.role.trim(),
    body.biography || '',
    body.image_url || '',
    body.email || '',
    body.phone || '',
    JSON.stringify((body.social_links || []).filter((link) => link.label && link.url)),
    body.published ? 1 : 0,
    Number(body.sort_order) || 0,
    now(),
  ];
}

router.get('/', async (req, res, next) => {
  try {
    const rows = await db.all(selectPublic);
    res.json(rows.map(present));
  } catch (e) { next(e); }
});

router.get('/admin', auth, requireModulePermission('cms_team', 'view'), async (req, res, next) => {
  try {
    const rows = await db.all('SELECT * FROM team_members ORDER BY sort_order,id');
    res.json(rows.map(present));
  } catch (e) { next(e); }
});

router.post('/admin', auth, requireModulePermission('cms_team', 'create'), async (req, res, next) => {
  try {
    const error = validate(req.body);
    if (error) return res.status(400).json({ error });
    const created = await db.get(
      `INSERT INTO team_members (name,role,biography,image_url,email,phone,social_links,published,sort_order,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      values(req.body),
    );
    await logAudit(db, { req, moduleCode: 'cms_team', recordType: 'team_member', recordId: String(created.id), action: 'create', newValues: req.body });
    res.status(201).json(present(created));
  } catch (e) { next(e); }
});

router.put('/admin/:id', auth, requireModulePermission('cms_team', 'edit'), async (req, res, next) => {
  try {
    const error = validate(req.body);
    if (error) return res.status(400).json({ error });
    const prev = await db.get('SELECT * FROM team_members WHERE id=$1', [req.params.id]);
    const updated = await db.get(
      `UPDATE team_members
       SET name=$1,role=$2,biography=$3,image_url=$4,email=$5,phone=$6,social_links=$7,published=$8,sort_order=$9,updated_at=$10
       WHERE id=$11 RETURNING *`,
      [...values(req.body), req.params.id],
    );
    if (!updated) return res.status(404).json({ error: 'Team member not found.' });
    await logAudit(db, { req, moduleCode: 'cms_team', recordType: 'team_member', recordId: String(updated.id), action: 'update', previousValues: prev, newValues: req.body });
    res.json(present(updated));
  } catch (e) { next(e); }
});

router.delete('/admin/:id', auth, requireModulePermission('cms_team', 'cancel'), async (req, res, next) => {
  try {
    const prev = await db.get('SELECT * FROM team_members WHERE id=$1', [req.params.id]);
    const result = await db.run('DELETE FROM team_members WHERE id=$1', [req.params.id]);
    if (!result.changes) return res.status(404).json({ error: 'Team member not found.' });
    await logAudit(db, { req, moduleCode: 'cms_team', recordType: 'team_member', recordId: String(req.params.id), action: 'delete', previousValues: prev });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
