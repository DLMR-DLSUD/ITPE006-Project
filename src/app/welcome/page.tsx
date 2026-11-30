import type { Metadata } from "next";
import { Landing } from "@/components/landing";

export const metadata: Metadata = {
  title: "AI-HAS IT · IT help that actually fixes things",
  description: "AI helpdesk that answers from approved SOPs with citations, runs safe actions after confirmation, and hands off to human agents.",
};

/** The landing page, also reachable while signed in (signed-out visitors get it at /). */
export default function WelcomePage() {
  return <Landing />;
}
