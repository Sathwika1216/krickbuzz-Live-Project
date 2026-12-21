import bcrypt from 'bcryptjs';
import jwt, { JsonWebTokenError, SignOptions, TokenExpiredError } from 'jsonwebtoken';
import { getJwtExpiresIn, getJwtSecret } from '../../config/env';
import { AppError } from '../../middleware/errorHandler';
import { LoginInput, SignupInput } from './auth.schemas';
import { AuthRepository, AuthResponse, PublicUser, TokenPayload, UserRecord } from './auth.types';

const DEFAULT_SALT_ROUNDS = 12;
// Pre-computed dummy bcrypt hash used to equalize timing when email does not exist.
const DUMMY_PASSWORD_HASH = '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

export interface AuthServiceOptions {
  saltRounds?: number;
  jwtSecret?: string;
  jwtExpiresIn?: string;
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export class AuthService {
  private readonly saltRounds: number;
  private readonly jwtSecretOverride?: string;
  private readonly jwtExpiresInOverride?: string;

  constructor(
    private readonly repository: AuthRepository,
    options: AuthServiceOptions = {}
  ) {
    this.saltRounds = options.saltRounds ?? DEFAULT_SALT_ROUNDS;
    this.jwtSecretOverride = options.jwtSecret;
    this.jwtExpiresInOverride = options.jwtExpiresIn;
  }

  private resolveJwtSecret(): string {
    return this.jwtSecretOverride ?? getJwtSecret();
  }

  private resolveJwtExpiresIn(): SignOptions['expiresIn'] {
    return (this.jwtExpiresInOverride ?? getJwtExpiresIn()) as SignOptions['expiresIn'];
  }

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, this.saltRounds);
  }

  async verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  signToken(user: PublicUser): string {
    const payload: TokenPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    return jwt.sign(payload, this.resolveJwtSecret(), {
      algorithm: 'HS256',
      expiresIn: this.resolveJwtExpiresIn(),
    });
  }

  verifyToken(token: string): TokenPayload {
    try {
      const decoded = jwt.verify(token, this.resolveJwtSecret(), {
        algorithms: ['HS256'],
      });

      if (
        typeof decoded !== 'object' ||
        decoded === null ||
        typeof decoded.sub !== 'string' ||
        typeof decoded.email !== 'string' ||
        (decoded.role !== 'fan' && decoded.role !== 'admin')
      ) {
        throw new AppError(401, 'Invalid authentication token', 'INVALID_TOKEN');
      }

      return decoded as TokenPayload;
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      if (err instanceof TokenExpiredError) {
        throw new AppError(401, 'Authentication token has expired', 'TOKEN_EXPIRED');
      }
      if (err instanceof JsonWebTokenError) {
        throw new AppError(401, 'Invalid authentication token', 'INVALID_TOKEN');
      }
      throw err;
    }
  }

  async signup(input: SignupInput): Promise<AuthResponse> {
    const existing = await this.repository.findByEmail(input.email);
    if (existing) {
      throw new AppError(409, 'An account with this email already exists', 'EMAIL_EXISTS');
    }

    const passwordHash = await this.hashPassword(input.password);

    // Public signup always assigns the 'fan' role server-side.
    const created = await this.repository.createUser({
      email: input.email,
      name: input.name,
      passwordHash,
      role: 'fan',
    });

    const user = toPublicUser(created);
    const token = this.signToken(user);

    return { token, user };
  }

  async login(input: LoginInput): Promise<AuthResponse> {
    const existing = await this.repository.findByEmail(input.email);
    if (!existing) {
      await bcrypt.compare(input.password, DUMMY_PASSWORD_HASH);
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const valid = await this.verifyPassword(input.password, existing.passwordHash);
    if (!valid) {
      throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const user = toPublicUser(existing);
    const token = this.signToken(user);

    return { token, user };
  }

  async getUserById(id: string): Promise<PublicUser | null> {
    const record = await this.repository.findById(id);
    return record ? toPublicUser(record) : null;
  }
}
