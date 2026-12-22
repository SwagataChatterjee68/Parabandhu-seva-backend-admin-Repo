import { Suspense } from "react";
import { FullPageLoader } from "@/components/common/FullPageLoader";
import { LoginScreen } from "@/features/auth/LoginScreen";

export const metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    // useSearchParams (for ?next= and ?reason=) needs a Suspense boundary.
    <Suspense fallback={<FullPageLoader />}>
      <LoginScreen />
    </Suspense>
  );
}
