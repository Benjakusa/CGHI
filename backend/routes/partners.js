const express = require('express');
const db = require('../db');
const auth = require('../middleware/auth');
const { requireModulePermission, requireCmsPublicationTransition, requireCmsPublishOnCreate } = require('../middleware/erpAuth');
const { logAudit } = require('../services/auditService');

const router = express.Router();
const now = () => new Date().toISOString();

router.get('/', async (req, res, next) => {
  try {
    res.json(await db.all('SELECT * FROM partners WHERE published=1 ORDER BY sort_order ASC, id ASC'));
  } catch (e) { next(e); }
});

router.get('/admin', auth, requireModulePermission('cms_partners', 'view'), async (req, res, next) => {
  try {
    res.json(await db.all('SELECT * FROM partners ORDER BY sort_order ASC, id ASC'));
  } catch (e) { next(e); }
});

router.post('/admin', auth, requireModulePermission('cms_partners', 'create'), requireCmsPublishOnCreate('partners'), async (req, res, next) => {
  try {
    const { name, logo_url, website, sort_order, published } = req.body;
    if (!name) return res.status(400).json({ error: 'Name is required.' });
    const row = await db.get(
      `INSERT INTO partners (name,logo_url,website,sort_order,published,updated_at)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [name, logo_url || '', website || '', sort_order || 0, published ? 1 : 0, now()],
    );
    await logAudit(db, { req, moduleCode: 'cms_partners', recordType: 'partner', recordId: String(row.id), action: 'create', newValues: req.body });
    res.json({ id: row.id });
  } catch (e) { next(e); }
});

router.put('/admin/:id', auth, requireModulePermission('cms_partners', 'edit'), requireCmsPublicationTransition('partners', 'partners'), async (req, res, next) => {
  try {
    const prev = await db.get('SELECT * FROM partners WHERE id=$1', [req.params.id]);
    const { name, logo_url, website, sort_order, published } = req.body;
    const r = await db.run(
      `UPDATE partners SET name=$1,logo_url=$2,website=$3,sort_order=$4,published=$5,updated_at=$6 WHERE id=$7`,
      [name, logo_url || '', website || '', sort_order || 0, published ? 1 : 0, now(), req.params.id],
    );
    if (r.changes === 0) return res.status(404).json({ error: 'Not found.' });
    await logAudit(db, { req, moduleCode: 'cms_partners', recordType: 'partner', recordId: String(req.params.id), action: 'update', previousValues: prev, newValues: req.body });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.patch('/admin/:id/publish', auth, requireCmsPublicationTransition('partners', 'partners'), async (req, res, next) => {
  try {
    const item = await db.get('SELECT published FROM partners WHERE id=$1', [req.params.id]);
    if (!item) return res.status(404).json({ error: 'Not found.' });
    const nextPub = item.published ? 0 : 1;
    await db.run('UPDATE partners SET published=$1, updated_at=$2 WHERE id=$3', [nextPub, now(), req.params.id]);
    await logAudit(db, { req, moduleCode: 'cms_partners', recordType: 'partner', recordId: String(req.params.id), action: nextPub ? 'publish' : 'unpublish' });
    res.json({ published: !item.published });
  } catch (e) { next(e); }
});

router.delete('/admin/:id', auth, requireModulePermission('cms_partners', 'cancel'), async (req, res, next) => {
  try {
    const prev = await db.get('SELECT * FROM partners WHERE id=$1', [req.params.id]);
    const r = await db.run('DELETE FROM partners WHERE id=$1', [req.params.id]);
    if (r.changes === 0) return res.status(404).json({ error: 'Not found.' });
    await logAudit(db, { req, moduleCode: 'cms_partners', recordType: 'partner', recordId: String(req.params.id), action: 'delete', previousValues: prev });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
