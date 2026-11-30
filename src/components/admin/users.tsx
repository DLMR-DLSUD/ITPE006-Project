"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { Badge, Button, Card, ErrorNote, Field, inputCls, PasswordInput, Spinner } from "../ui";
import type { PublicUser } from "@/lib/types";

type Row = PublicUser & { locked: boolean };

export function UsersTab({ me }: { me: PublicUser }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  const [f, setF] = useState({ name: "", email: "", role: "employee", department: "", password: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<{ items: Row[] }>("/api/v1/admin/users?pageSize=100").then((r) => setRows(r.items), (e) => setError(e.message)), []);
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  async function patch(id: string, body: Record<string, unknown>) {
    setError("");
    try {
      await api(`/api/v1/admin/users/${id}`, { method: "PATCH", json: body });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // shared by the phone cards and the desktop table
  const roleSelect = (u: Row, className = "") => (
    <select
      aria-label={`Role for ${u.email}`}
      className={`${inputCls} h-10 w-auto py-1 ${className}`}
      value={u.role}
      disabled={u.id === me.id}
      onChange={(e) => patch(u.id, { role: e.target.value })}
    >
      <option value="employee">employee</option>
      <option value="agent">agent</option>
      <option value="admin">admin</option>
    </select>
  );
  const directory = (u: Row) => (u.disabled ? <Badge tone="bad">disabled</Badge> : u.locked ? <Badge tone="warn">locked</Badge> : <Badge tone="good">active</Badge>);
  const actions = (u: Row) => (
    <>
      {u.locked && (
        <Button size="sm" variant="mint" onClick={() => patch(u.id, { unlock: true })}>
          Unlock
        </Button>
      )}
      {u.id !== me.id && (
        <Button size="sm" variant={u.disabled ? "secondary" : "danger"} onClick={() => patch(u.id, { disabled: !u.disabled })}>
          {u.disabled ? "Enable" : "Disable"}
        </Button>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      {error && <ErrorNote error={error} />}
      <Card className="overflow-hidden p-0">
        {!rows ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : (
          <>
          <ul className="divide-y divide-border sm:hidden">
            {rows.map((u) => (
              <li key={u.id} className="space-y-2.5 px-4 py-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">
                      {u.name} {u.id === me.id && <Badge tone="mint">you</Badge>}
                    </p>
                    <p className="truncate text-xs text-muted">
                      {u.email}
                      {u.department && ` · ${u.department}`}
                    </p>
                  </div>
                  {directory(u)}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {roleSelect(u, "flex-1")}
                  {actions(u)}
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto p-2 sm:block">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-muted">
                <tr className="border-b border-border">
                  <th className="px-2 py-2 font-semibold">User</th>
                  <th className="py-2 pr-2 font-semibold">Department</th>
                  <th className="py-2 pr-2 font-semibold">Role</th>
                  <th className="py-2 pr-2 font-semibold">Directory</th>
                  <th className="py-2 pr-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id} className="border-b border-border last:border-0">
                    <td className="px-2 py-2">
                      <span className="font-semibold">{u.name}</span> {u.id === me.id && <Badge tone="mint">you</Badge>}
                      <span className="block text-xs text-muted">{u.email}</span>
                    </td>
                    <td className="py-2 pr-2 text-muted">{u.department}</td>
                    <td className="py-2 pr-2">{roleSelect(u)}</td>
                    <td className="py-2 pr-2">{directory(u)}</td>
                    <td className="py-2 pr-2">
                      <div className="flex justify-end gap-1">{actions(u)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>
      <Card>
        <h3 className="mb-3 font-medium">➕ Add user</h3>
        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await api("/api/v1/admin/users", { method: "POST", json: f });
              setF({ name: "", email: "", role: "employee", department: "", password: "" });
              await load();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Name">
            <input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
          </Field>
          <Field label="Email">
            <input className={inputCls} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
          </Field>
          <Field label="Department">
            <input className={inputCls} value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })} />
          </Field>
          <Field label="Role">
            <select className={inputCls} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
              <option>employee</option>
              <option>agent</option>
              <option>admin</option>
            </select>
          </Field>
          <Field label="Temporary password" hint="8+ chars, upper/lower case + number">
            <PasswordInput className={inputCls} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required autoComplete="new-password" />
          </Field>
          <div className="flex items-end">
            <Button variant="primary" disabled={busy} type="submit" className="w-full">
              Create user
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
