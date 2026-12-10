import type { PrismaClient } from "@prisma/client";
import { hashPassword, isValidEmail, normalizeEmail } from "./password";

export const MIN_AGENCY_PASSWORD_LENGTH = 12;

export interface ProvisionAgencyUserInput {
  email: string;
  name: string;
  password: string;
}

export interface ProvisionedAgencyUser {
  id: string;
  email: string;
  name: string;
  createdAt: Date;
}

export class DuplicateAgencyUserError extends Error {
  constructor(email: string) {
    super(`An agency account already exists for ${email}.`);
    this.name = "DuplicateAgencyUserError";
  }
}

export async function provisionAgencyUser(
  input: ProvisionAgencyUserInput,
  db: PrismaClient,
): Promise<ProvisionedAgencyUser> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();

  if (!isValidEmail(email)) {
    throw new Error("A valid email address is required.");
  }
  if (name.length === 0) {
    throw new Error("Display name is required.");
  }
  if (input.password.length < MIN_AGENCY_PASSWORD_LENGTH) {
    throw new Error(
      `Password must be at least ${MIN_AGENCY_PASSWORD_LENGTH} characters long.`,
    );
  }

  const existing = await db.agencyUser.findUnique({
    where: { email },
    select: { id: true },
  });
  if (existing) {
    throw new DuplicateAgencyUserError(email);
  }

  const passwordHash = await hashPassword(input.password);

  return db.agencyUser.create({
    data: {
      email,
      name,
      passwordHash,
    },
    select: {
      id: true,
      email: true,
      name: true,
      createdAt: true,
    },
  });
}
