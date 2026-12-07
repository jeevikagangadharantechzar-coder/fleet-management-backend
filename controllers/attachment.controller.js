import AppError from '../utils/AppError.js';
import { ATTACHMENT_DIR, removeFiles } from '../middleware/upload.js';
import { addAttachments, findAttachment, removeAttachment, sendAttachment } from '../services/attachment.service.js';
import { audit } from '../services/audit.service.js';

/*
 * Upload / view / delete handlers for a model with an `attachments` array.
 *   POST   /:id/attachments           multipart "files" (several)
 *   GET    /:id/attachments/:attId    streams the private file
 *   DELETE /:id/attachments/:attId
 * Permission checks happen in the routes.
 */
export function attachmentHandlers({ Model, entityType, labelOf }) {
  const load = async (id) => {
    const doc = await Model.findById(id);
    if (!doc) throw new AppError(`${entityType[0].toUpperCase()}${entityType.slice(1)} not found.`, 404);
    return doc;
  };

  return {
    async upload(req, res) {
      let doc;
      try {
        doc = await load(req.params.id);
      } catch (err) {
        removeFiles(ATTACHMENT_DIR, (req.uploadedFiles || []).map((f) => f.filename));
        throw err;
      }
      const added = await addAttachments(doc, req.uploadedFiles, req.user._id, ATTACHMENT_DIR);
      await audit(req, {
        action: `${entityType}.attachment.add`,
        entityType,
        entityId: doc._id,
        entityLabel: labelOf(doc),
        summary: `Attached ${added.map((a) => a.originalName).join(', ')} to ${labelOf(doc)}`,
      });
      res.status(201).json({ success: true, message: `${added.length} file${added.length === 1 ? '' : 's'} uploaded`, data: added });
    },

    async download(req, res) {
      const doc = await load(req.params.id);
      await sendAttachment(res, findAttachment(doc, req.params.attId), ATTACHMENT_DIR);
    },

    async remove(req, res) {
      const doc = await load(req.params.id);
      const att = await removeAttachment(doc, req.params.attId, ATTACHMENT_DIR);
      await audit(req, {
        action: `${entityType}.attachment.remove`,
        entityType,
        entityId: doc._id,
        entityLabel: labelOf(doc),
        summary: `Removed ${att.originalName} from ${labelOf(doc)}`,
      });
      res.json({ success: true, message: 'File removed' });
    },
  };
}
