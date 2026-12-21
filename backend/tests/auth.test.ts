import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { createRequireAuth, requireRole } from '../src/middleware/auth';
import { AppError, errorHandler } from '../src/middleware/errorHandler';
import { AuthService } from '../src/modules/auth/auth.service';
import { AuthRepository, CreateUserInput, UserRecord } from '../src/modules/auth/auth.types';

const TEST_JWT_SECRET = 'test-only-jwt-secret-key-at-least-32-chars-long';

class InMemoryAuthRepository implements AuthRepository {
  private readonly users = new Map<string, UserRecord>();

  async findByEmail(email: string): Promise<UserRecord | null> {
    for (const user of this.users.values()) {
      if (user.email === email) return user;
    }
    return null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async createUser(input: CreateUserInput): Promise<UserRecord> {
    const existing = await this.findByEmail(input.email);
    if (existing) {
      throw new AppError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
    }

    const record: UserRecord = {
      id: crypto.randomUUID(),
      email: input.email,
      name: input.name,
      passwordHash: input.passwordHash,
      role: input.role,
      createdAt: new Date(),
    };
    this.users.set(record.id, record);
    return record;
  }

  deleteById(id: string): void {
    this.users.delete(id);
  }

  setRole(id: string, role: UserRecord['role']): void {
    const user = this.users.get(id);
    if (user) {
      this.users.set(id, { ...user, role });
    }
  }
}

describe('Authentication and Authorization (M1)', () => {
  let repo: InMemoryAuthRepository;
  let authService: AuthService;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    repo = new InMemoryAuthRepository();
    authService = new AuthService(repo, {
      saltRounds: 4, // fast for unit tests; production defaults to 12
      jwtSecret: TEST_JWT_SECRET,
      jwtExpiresIn: '1h',
    });
    app = createApp({ authService });
  });

  it('POST /api/auth/signup creates a fan user, hashes password with bcrypt, and returns JWT', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: '  Fan@Example.COM  ',
      password: 'password123',
      name: '  Cricket Fan  ',
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: 'fan@example.com',
      name: 'Cricket Fan',
      role: 'fan',
    });
    expect(res.body.user.id).toBeTruthy();
    expect(res.body.user).not.toHaveProperty('passwordHash');

    const stored = await repo.findByEmail('fan@example.com');
    expect(stored).not.toBeNull();
    expect(stored!.passwordHash).not.toBe('password123');
    expect(stored!.passwordHash.startsWith('$2')).toBe(true);
    expect(await bcrypt.compare('password123', stored!.passwordHash)).toBe(true);
  });

  it('POST /api/auth/signup never trusts a role supplied by the client', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'hacker@example.com',
      password: 'password123',
      name: 'Sneaky User',
      role: 'admin',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');

    const stored = await repo.findByEmail('hacker@example.com');
    expect(stored?.role).toBe('fan');
  });

  it('POST /api/auth/signup rejects duplicate email with 409', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan One',
    });

    const dup = await request(app).post('/api/auth/signup').send({
      email: 'FAN@example.com',
      password: 'anotherpassword',
      name: 'Fan Two',
    });

    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('EMAIL_EXISTS');
  });

  it('POST /api/auth/signup validates request body and rejects invalid JSON with 400', async () => {
    const badEmail = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: 'password123',
      name: 'Fan',
    });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.code).toBe('VALIDATION_ERROR');

    const shortPassword = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: '123',
      name: 'Fan',
    });
    expect(shortPassword.status).toBe(400);

    const badJson = await request(app)
      .post('/api/auth/signup')
      .set('Content-Type', 'application/json')
      .send('{invalid-json');
    expect(badJson.status).toBe(400);
    expect(badJson.body.code).toBe('INVALID_JSON');
  });

  it('POST /api/auth/login returns token and user for valid credentials', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Cricket Fan',
    });

    const res = await request(app).post('/api/auth/login').send({
      email: 'fan@example.com',
      password: 'password123',
    });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user).toMatchObject({
      email: 'fan@example.com',
      name: 'Cricket Fan',
      role: 'fan',
    });
  });

  it('POST /api/auth/login rejects wrong password and unknown email with generic 401', async () => {
    await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Cricket Fan',
    });

    const wrongPw = await request(app).post('/api/auth/login').send({
      email: 'fan@example.com',
      password: 'wrongpassword',
    });
    const unknownEmail = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'password123',
    });

    expect(wrongPw.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPw.body.error).toBe(unknownEmail.body.error);
  });

  it('GET /api/auth/me enforces JWT authentication accurately', async () => {
    const signup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Cricket Fan',
    });
    const token = signup.body.token as string;
    const userId = signup.body.user.id as string;

    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', 'Basic abc')).status
    ).toBe(401);
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', 'Bearer invalid.jwt.token'))
        .status
    ).toBe(401);

    const expiredToken = jwt.sign(
      { sub: userId, email: 'fan@example.com', role: 'fan' },
      TEST_JWT_SECRET,
      { algorithm: 'HS256', expiresIn: -10 }
    );
    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.code).toBe('TOKEN_EXPIRED');

    const okRes = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(okRes.status).toBe(200);
    expect(okRes.body.user).toMatchObject({
      id: userId,
      email: 'fan@example.com',
      role: 'fan',
    });

    repo.deleteById(userId);
    const deletedUserRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    expect(deletedUserRes.status).toBe(401);
  });

  it('requireRole enforces admin role strictly server-side from persisted user record', async () => {
    const express = (await import('express')).default;
    const roleApp = express();
    const requireAuth = createRequireAuth(authService);
    roleApp.post('/admin-only', requireAuth, requireRole('admin'), (req, res) => {
      res.status(200).json({ ok: true, by: req.user?.email });
    });
    roleApp.use(errorHandler);

    const fanSignup = await request(app).post('/api/auth/signup').send({
      email: 'fan@example.com',
      password: 'password123',
      name: 'Fan',
    });
    const fanId = fanSignup.body.user.id as string;

    // Unauthenticated -> 401
    expect((await request(roleApp).post('/admin-only')).status).toBe(401);

    // Fan -> 403
    expect(
      (
        await request(roleApp)
          .post('/admin-only')
          .set('Authorization', `Bearer ${fanSignup.body.token}`)
      ).status
    ).toBe(403);

    // Even a token claiming admin signed with server secret is denied if DB says fan
    const forgedRoleClaim = jwt.sign(
      { sub: fanId, email: 'fan@example.com', role: 'admin' },
      TEST_JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '1h' }
    );
    expect(
      (await request(roleApp).post('/admin-only').set('Authorization', `Bearer ${forgedRoleClaim}`))
        .status
    ).toBe(403);

    // Provisioned admin -> 200
    const adminHash = await authService.hashPassword('adminpassword123');
    const admin = await repo.createUser({
      email: 'admin@krikbuzz.live',
      name: 'Match Admin',
      passwordHash: adminHash,
      role: 'admin',
    });
    const adminToken = authService.signToken({
      id: admin.id,
      email: admin.email,
      name: admin.name,
      role: admin.role,
    });
    const adminRes = await request(roleApp)
      .post('/admin-only')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({ ok: true, by: 'admin@krikbuzz.live' });

    // Demoting admin in DB revokes access immediately without waiting for token expiry
    repo.setRole(admin.id, 'fan');
    expect(
      (await request(roleApp).post('/admin-only').set('Authorization', `Bearer ${adminToken}`))
        .status
    ).toBe(403);
  });
});
