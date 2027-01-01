import Link from "next/link"

import { Button } from "@/components/ui/button"

export const metadata = { title: "Page not found" }

export default function NotFound() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-background px-6 text-center">
      <h1 className="text-4xl font-medium tracking-tight sm:text-5xl">There&apos;s nothing here</h1>
      <p className="max-w-md text-muted-foreground">
        If someone sent you a session link, check that you copied all of it. Session codes are six digits.
      </p>
      <Button asChild>
        <Link href="/#join">Join a session</Link>
      </Button>
    </main>
  )
}
