import { redirect } from "next/navigation";

// "/" immediately redirects to /dashboard without rendering any UI, so there is
// no shell for Next.js to validate for instant navigation.
export const instant = false;

/** "/" has no content of its own; the dashboard is the home page. */
export default function HomePage() {
  redirect("/dashboard");
}
