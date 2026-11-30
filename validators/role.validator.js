import { body, param } from 'express-validator';

export const roleIdRule = [param('id').isMongoId().withMessage('Invalid role id')];

const name = () => body('name').trim().isLength({ min: 2, max: 50 }).withMessage('Role name must be 2-50 characters');
const description = () =>
  body('description').optional({ values: 'null' }).trim().isLength({ max: 200 }).withMessage('Description must be at most 200 characters');
const permissions = () => [
  body('permissions').isArray().withMessage('permissions must be a list'),
  body('permissions.*').isString().withMessage('Each permission must be a text key'),
];

export const roleStatusRules = [...roleIdRule, body('isActive').isBoolean().withMessage('isActive must be true or false').toBoolean()];

export const createRoleRules = [name(), description(), ...permissions()];

export const updateRoleRules = [
  ...roleIdRule,
  name().optional(),
  description(),
  body('permissions').optional().isArray().withMessage('permissions must be a list'),
  body('permissions.*').optional().isString().withMessage('Each permission must be a text key'),
];
