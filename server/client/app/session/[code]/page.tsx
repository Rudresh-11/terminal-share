// app/session/[code]/page.tsx

import SessionShell from "@/components/terminal/session-shell"

export default async function SessionPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params

  return <SessionShell sessionCode={code} />
}
