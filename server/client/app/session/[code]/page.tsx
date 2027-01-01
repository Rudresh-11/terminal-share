import type { Metadata } from "next"
import { notFound } from "next/navigation"

import SessionShell from "@/components/terminal/session-shell"

type Props = { params: Promise<{ code: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params
  return { title: `Session ${code}`, robots: { index: false, follow: false } }
}

export default async function SessionPage({ params }: Props) {
  const { code } = await params
  if (!/^\d{6}$/.test(code)) notFound()

  return <SessionShell sessionCode={code} />
}
