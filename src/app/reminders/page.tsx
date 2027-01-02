"use client";
import { useState, useEffect } from "react";

interface Reminder { id: number; title: string; description?: string | null; due_date?: string | null }

export default function RemindersPage() {
  const [reminders, setReminders] = useState<Reminder[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/reminders")
      .then((res) => res.json())
      .then((d) => (d.success ? setReminders(d.data || []) : setError(d.error || "Reminders could not be loaded")))
      .catch(() => setError("Reminders could not be loaded"));
  }, []);

  return (
    <div className="p-4 sm:p-6 max-w-3xl">
      <h1 className="text-xl font-semibold mb-4">Reminders</h1>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!error && !reminders && <p className="text-sm text-muted-foreground">Loading…</p>}
      {reminders?.length === 0 && <p className="text-sm text-muted-foreground">No reminders yet.</p>}
      {!!reminders?.length && (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {reminders.map((r) => (
            <li key={r.id} className="p-3 flex flex-wrap justify-between gap-2 text-sm">
              <span className="font-medium">{r.title}</span>
              <span className="text-muted-foreground">{r.due_date ? new Date(r.due_date).toLocaleDateString() : ""}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
