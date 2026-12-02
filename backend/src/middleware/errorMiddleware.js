const notFound = (req, res, next) => {
  const error = new Error(`Not Found - ${req.originalUrl}`);
  res.status(404);
  next(error);
};

const errorHandler = (err, req, res, next) => {
  let statusCode = res.statusCode === 200 ? 500 : res.statusCode;
  let message = err.message || 'Internal server error';
  const details = err.details || null;

  if (err.code === 'LIMIT_FILE_SIZE') {
    statusCode = 413;
    const maxMb = Number(process.env.MAX_ZIP_UPLOAD_MB || 100);
    message = `Archive exceeds the ${maxMb} MB upload limit. Exclude node_modules/ before zipping or provide a Git repository URL instead.`;
  } else if (err.statusCode || err.status) {
    statusCode = err.statusCode || err.status;
  } else if (err.code === 'P2002') {
    statusCode = 409;
    message = 'Duplicate field value entered';
  } else if (err.code === 'P2025') {
    statusCode = 404;
    message = 'Resource not found';
  } else if (err.code === 'P2003') {
    statusCode = 400;
    message = 'Invalid relation reference';
  } else if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Not authorized to access this route';
  }

  res.status(statusCode).json({
    success: false,
    message,
    data: details,
    stack: process.env.NODE_ENV === 'production' ? null : err.stack
  });
};

module.exports = { notFound, errorHandler };
