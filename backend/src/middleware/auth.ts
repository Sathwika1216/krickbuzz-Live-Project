import { Request, Response, NextFunction } from 'express';
import { AuthService } from '../modules/auth/auth.service';
import { UserRole } from '../modules/auth/auth.types';
import { AppError } from './errorHandler';

function extractBearerToken(authorizationHeader?: string): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const parts = authorizationHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return null;
  }
  return parts[1];
}

export function createRequireAuth(authService: AuthService) {
  return async function requireAuth(req: Request, _res: Response, next: NextFunction) {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
        return;
      }

      const payload = authService.verifyToken(token);
      const user = await authService.getUserById(payload.sub);
      if (!user) {
        next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
        return;
      }

      // Attach authoritative user record from storage so role changes apply immediately.
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError(403, 'Insufficient permissions', 'FORBIDDEN'));
      return;
    }

    next();
  };
}
