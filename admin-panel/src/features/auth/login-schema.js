import { z } from "zod";

/**
 * Client-side checks for the login form. They only improve the experience;
 * the backend validates the same fields again (adminLoginBody).
 */
export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Email is required")
    .max(191, "Email is too long")
    .pipe(z.email("Enter a valid email address")),
  password: z.string().min(1, "Password is required").max(128, "Password is too long"),
});

/**
 * Turns a backend error into a safe message for the login form.
 * Messages never reveal whether an email belongs to an admin.
 * @param {{ status?: number, code?: string, message?: string, retryAfterSeconds?: number }} error
 */
export function loginErrorMessage(error) {
  switch (error?.code) {
    case "INVALID_CREDENTIALS":
      return "Invalid email or password.";
    case "LOGIN_RATE_LIMITED":
    case "RATE_LIMITED": {
      const minutes = Math.max(1, Math.ceil((error.retryAfterSeconds ?? 60) / 60));
      return `Too many sign-in attempts. Please try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
    }
    case "ADMIN_DISABLED":
      return "This admin account is disabled. Contact a Super Admin.";
    case "ADMIN_NO_ROLES":
      return "This admin account has no admin role yet. Contact a Super Admin.";
    case "ACCOUNT_SUSPENDED":
      return "This account is suspended. Please contact support.";
    case "ACCOUNT_PENDING":
      return "This account is not active yet.";
    case "VALIDATION_ERROR":
      return "Please check the email and password and try again.";
    case "NETWORK_ERROR":
      return error.message;
    default:
      return "Sign-in failed. Please try again.";
  }
}
