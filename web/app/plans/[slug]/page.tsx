import { Suspense } from "react";
import type { Metadata } from "next";
import { Workspace } from "@/components/plan/workspace";

export const metadata: Metadata = { title: "Campaign plan · rep workspace", robots: { index: false, follow: false } };

async function Inner({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <Workspace slug={slug} />;
}

export default function PlanPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<div className="m-6 h-96 animate-pulse rounded-2xl border bg-muted/40" />}>
      <Inner params={params} />
    </Suspense>
  );
}
