import { body, param } from 'express-validator';
import { passwordRule } from './auth.validator.js';

export const userIdRule = [param('id').isMongoId().withMessage('Invalid user id')];

const common = {
  name: () => body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Name must be 2-100 characters'),
  email: () =>
    body('email').isEmail().withMessage('A valid email is required').normalizeEmail({ gmail_remove_dots: false }),
  phone: () =>
    body('phone')
      .optional({ values: 'falsy' })
      .trim()
      .matches(/^[0-9+\-\s()]{7,20}$/)
      .withMessage('Invalid phone number'),
  // Roles are dynamic – existence is checked against the roles collection in the service.
  role: () => body('role').isString().trim().matches(/^[a-z][a-z0-9_]{1,49}$/).withMessage('Invalid role'),
};

export const createUserRules = [
  common.name(),
  common.email(),
  common.phone(),
  common.role(),
  passwordRule('password'),
  body('isActive').optional().isBoolean().withMessage('isActive must be true or false').toBoolean(),
];

// Every field optional on update; password is changed through its own endpoints.
export const updateUserRules = [
  ...userIdRule,
  common.name().optional(),
  common.email().optional(),
  common.phone(),
  common.role().optional(),
  body('password').not().exists().withMessage('Use the reset-password endpoint to change passwords'),
];

export const statusRules = [
  ...userIdRule,
  body('isActive').isBoolean().withMessage('isActive must be true or false').toBoolean(),
];

export const resetPasswordRules = [...userIdRule, passwordRule('password')];
