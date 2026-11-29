const jwt = require('jsonwebtoken');
const ApiError = require('../utils/ApiError');
const { prisma } = require('../config/db');

function createProtect({ db = prisma, getSecret = () => process.env.JWT_SECRET } = {}) {
  return async (req, res, next) => {
    let token;

    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith('Bearer ')
    ) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      throw new ApiError(401, 'Not authorized to access this route');
    }

    const secret = getSecret();
    if (!secret) {
      throw new ApiError(500, 'Server JWT configuration is missing');
    }

    let decoded;
    try {
      decoded = jwt.verify(token, secret);
    } catch (err) {
      throw new ApiError(401, 'Not authorized to access this route');
    }

    if (!decoded || !decoded.id) {
      throw new ApiError(401, 'Not authorized to access this route');
    }

    const user = await db.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        email: true,
        createdAt: true,
        updatedAt: true
      }
    });

    if (!user) {
      throw new ApiError(401, 'Not authorized: user account not found');
    }

    req.user = user;
    next();
  };
}

const protect = createProtect();

module.exports = { protect, createProtect };
