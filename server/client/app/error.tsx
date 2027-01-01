"use client"

import { useEffect } from "react"

import { Button } from "@/components/ui/button"

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-background px-6 text-center">
      <h1 className="text-4xl font-medium tracking-tight sm:text-5xl">This page stopped working</h1>
      <p className="max-w-md text-muted-foreground">
        The shared terminal isn&apos;t affected. Reload to get back to it.
      </p>
      <Button onClick={() => window.location.reload()}>Reload</Button>
    </main>
  )
}
