const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const ApiError = require('../utils/ApiError');
const { prisma } = require('../config/db');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function signToken(userId, getSecret, getExpiresIn) {
  const secret = getSecret();
  if (!secret) {
    throw new ApiError(500, 'Server JWT configuration is missing');
  }
  return jwt.sign({ id: userId }, secret, {
    expiresIn: getExpiresIn() || '1d'
  });
}

function createAuthController({
  db = prisma,
  getSecret = () => process.env.JWT_SECRET,
  getExpiresIn = () => process.env.JWT_EXPIRES_IN
} = {}) {
  const register = async (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!EMAIL_REGEX.test(rawEmail)) {
      throw new ApiError(400, 'Please provide a valid email address');
    }
    if (password.length < 6) {
      throw new ApiError(400, 'Password must be at least 6 characters long');
    }

    const existing = await db.user.findUnique({
      where: { email: rawEmail },
      select: { id: true }
    });
    if (existing) {
      throw new ApiError(409, 'An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await db.user.create({
      data: {
        email: rawEmail,
        passwordHash
      },
      select: {
        id: true,
        email: true,
        createdAt: true
      }
    });

    const token = signToken(user.id, getSecret, getExpiresIn);

    res.status(201).json({
      success: true,
      message: 'Authentication successful',
      data: {
        token,
        user: {
          id: user.id,
          email: user.email
        }
      }
    });
  };

  const login = async (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawEmail || !password) {
      throw new ApiError(400, 'Please provide an email and password');
    }

    const user = await db.user.findUnique({
      where: { email: rawEmail },
      select: {
        id: true,
        email: true,
        passwordHash: true
      }
    });

    if (!user) {
      throw new ApiError(401, 'Invalid credentials');
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      throw new ApiError(401, 'Invalid credentials');
    }

    const token = signToken(user.id, getSecret, getExpiresIn);

    res.status(200).json({
      success: true,
      message: 'Authentication successful',
      data: {
        token,
        user: {
          id: user.id,
          email: user.email
        }
      }
    });
  };

  const logout = async (req, res) => {
    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
      data: {}
    });
  };

  const getMe = async (req, res) => {
    if (!req.user) {
      throw new ApiError(401, 'Not authorized to access this route');
    }

    const user = await db.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        email: true,
        createdAt: true,
        updatedAt: true
      }
    });

    if (!user) {
      throw new ApiError(404, 'User not found');
    }

    res.status(200).json({
      success: true,
      message: 'User retrieved',
      data: user
    });
  };

  return { register, login, logout, getMe };
}

const defaultController = createAuthController();

module.exports = {
  ...defaultController,
  createAuthController
};
