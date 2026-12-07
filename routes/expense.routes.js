import { Router } from 'express';
import { body, param } from 'express-validator';
import { protect } from '../middleware/auth.js';
import { requireAnyPermission, requirePermission } from '../middleware/permission.js';
import { validate } from '../middleware/validate.js';
import { RECEIPT_DIR, uploadReceipt } from '../middleware/upload.js';
import * as svc from '../services/expense.service.js';
import { sendAttachment } from '../services/attachment.service.js';
import { audit } from '../services/audit.service.js';

/*
 *  GET    /api/expenses                 expenses.view (all) | expenses.submit (own)
 *  POST   /api/expenses                 expenses.submit   multipart: fields + "receipt" file
 *  GET    /api/expenses/:id             owner or expenses.view
 *  GET    /api/expenses/:id/receipt     owner or expenses.view (streams the first receipt file)
 *  GET    /api/expenses/:id/attachments/:attId     owner or expenses.view (streams one file)
 *  DELETE /api/expenses/:id/attachments/:attId     owner, while Pending / Returned
 *  PUT    /api/expenses/:id             owner – correct & resubmit (multipart)
 *  PATCH  /api/expenses/:id/review      expenses.review   { decision: approve|return|reject, comment }
 *  PATCH  /api/expenses/:id/pay         expenses.pay      { method, reference }
 *  PATCH  /api/expenses/:id/reconcile   expenses.pay      { reconciled }
 */
const router = Router();
router.use(protect);
const id = [param('id').isMongoId().withMessage('Invalid expense id')];
const label = (e) => `${e.expenseNumber} · ${e.category} ${e.currency} ${e.amount}${e.originalCurrency ? ` (${e.originalCurrency} ${e.originalAmount} @ ${e.exchangeRate})` : ''}`;

router.get('/', requireAnyPermission('expenses.view', 'expenses.submit'), async (req, res) => {
  const { items, meta } = await svc.listExpenses(req.user, req.query);
  res.json({ success: true, data: items, meta });
});

router.post('/', requirePermission('expenses.submit'), uploadReceipt, async (req, res) => {
  const e = await svc.submitExpense(req.user, req.body, req.uploadedFiles);
  await audit(req, { action: 'expense.submit', entityType: 'expense', entityId: e._id, entityLabel: e.expenseNumber, summary: `Submitted ${label(e)}`, after: e });
  res.status(201).json({ success: true, message: 'Expense submitted for review', data: svc.forViewer(req.user, e) });
});

router.get('/:id', requireAnyPermission('expenses.view', 'expenses.submit'), id, validate, async (req, res) => {
  res.json({ success: true, data: await svc.getExpense(req.user, req.params.id) });
});

// First receipt (kept for older clients); every file is also available by id below.
router.get('/:id/receipt', requireAnyPermission('expenses.view', 'expenses.submit'), id, validate, async (req, res) => {
  await sendAttachment(res, await svc.receiptAttachment(req.user, req.params.id), RECEIPT_DIR);
});

const attId = [...id, param('attId').isMongoId().withMessage('Invalid attachment id')];
router.get('/:id/attachments/:attId', requireAnyPermission('expenses.view', 'expenses.submit'), attId, validate, async (req, res) => {
  await sendAttachment(res, await svc.receiptAttachment(req.user, req.params.id, req.params.attId), RECEIPT_DIR);
});

// Submitter removes one receipt while the expense is Pending / Returned
router.delete('/:id/attachments/:attId', requirePermission('expenses.submit'), attId, validate, async (req, res) => {
  const { expense: e, removed } = await svc.removeExpenseAttachment(req.user, req.params.id, req.params.attId);
  await audit(req, { action: 'expense.attachment.remove', entityType: 'expense', entityId: e._id, entityLabel: e.expenseNumber, summary: `Removed ${removed.originalName} from ${e.expenseNumber}` });
  res.json({ success: true, message: 'File removed', data: svc.forViewer(req.user, e) });
});

// multipart: fields + "receipts" (several files) or "receipt" (one) – new files are added to the existing ones
router.put('/:id', requirePermission('expenses.submit'), id, validate, uploadReceipt, async (req, res) => {
  const e = await svc.resubmitExpense(req.user, req.params.id, req.body, req.uploadedFiles);
  await audit(req, { action: 'expense.resubmit', entityType: 'expense', entityId: e._id, entityLabel: e.expenseNumber, summary: `Resubmitted ${label(e)}` });
  res.json({ success: true, message: 'Expense resubmitted', data: svc.forViewer(req.user, e) });
});

router.patch(
  '/:id/review',
  requirePermission('expenses.review'),
  id,
  body('decision').isIn(['approve', 'return', 'reject']).withMessage('Decision must be approve, return or reject'),
  body('comment').optional().isString().isLength({ max: 500 }),
  validate,
  async (req, res) => {
    const e = await svc.reviewExpense(req.user, req.params.id, req.body);
    await audit(req, { action: `expense.${req.body.decision}`, entityType: 'expense', entityId: e._id, entityLabel: e.expenseNumber, summary: `${e.status} ${label(e)}${e.reviewComment ? ` – ${e.reviewComment}` : ''}` });
    res.json({ success: true, message: `Expense ${e.status.toLowerCase()}`, data: e });
  },
);

router.patch('/:id/pay', requirePermission('expenses.pay'), id, body('method').isString().trim().notEmpty().withMessage('Payment method is required'), validate, async (req, res) => {
  const e = await svc.payExpense(req.user, req.params.id, req.body);
  await audit(req, { action: 'expense.pay', entityType: 'expense', entityId: e._id, entityLabel: e.expenseNumber, summary: `Paid ${label(e)} via ${e.payment.method}` });
  res.json({ success: true, message: 'Payment recorded', data: e });
});

router.patch('/:id/reconcile', requirePermission('expenses.pay'), id, validate, async (req, res) => {
  const e = await svc.reconcileExpense(req.user, req.params.id, req.body);
  await audit(req, { action: 'expense.reconcile', entityType: 'expense', entityId: e._id, entityLabel: e.expenseNumber, summary: `${e.reconciled ? 'Reconciled' : 'Un-reconciled'} ${label(e)}` });
  res.json({ success: true, message: e.reconciled ? 'Marked as reconciled' : 'Reconciliation removed', data: e });
});

export default router;
