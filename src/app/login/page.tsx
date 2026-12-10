import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getOptionalAgencySession } from "@/lib/auth";
import { LoginForm } from "@/components/agency/LoginForm";
import "../agency.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Agency Sign In — ClientFlow",
  robots: { index: false, follow: false },
};

export default async function LoginPage() {
  const session = await getOptionalAgencySession();
  if (session) {
    redirect("/app");
  }

  return (
    <div className="cf-agency-page">
      <main className="cf-login-wrap">
        <LoginForm />
      </main>
    </div>
  );
}
