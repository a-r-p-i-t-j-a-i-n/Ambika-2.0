/**
 * Saved Drafts (Purchase FMS) — read-only.
 * Base path: /api/v1/procurement/saved-drafts
 *
 * GET /?types=INDENT,PO   every saved draft across Purchase (all types by
 * default), newest change first. Open to signed-in users, as every Purchase FMS
 * list is; each row opens the record's own page, which applies its own rules.
 */
import { Router } from 'express';
import { protect } from '../../../middleware/auth.middleware.js';
import asyncHandler from '../../../middleware/asyncHandler.js';
import { ApiResponse } from '../../../utils/apiResponse.js';
import { savedDraftsService } from './savedDrafts.service.js';

const router = Router();
router.use(protect);

router.get('/', asyncHandler(async (req, res) => {
  const data = await savedDraftsService.list({ types: req.query.types });
  res.json(ApiResponse.ok('Saved drafts', data));
}));

export default router;
