/** Base HTTP error with an explicit status code safe to return to clients. */
export class AppError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
  }
}

export class BadRequestError extends AppError {
  constructor(message: string) {
    super(400, message);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Unauthorized") {
    super(401, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Not found") {
    super(404, message);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, message);
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message = "File exceeds maximum allowed size") {
    super(413, message);
  }
}

export class UnprocessableEntityError extends AppError {
  constructor(message = "Unprocessable document content") {
    super(422, message);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = "External service unavailable") {
    super(503, message);
  }
}
