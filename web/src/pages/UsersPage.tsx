import { useEffect, useState } from "react";
import { api, type Role, type User } from "../api";

export function UsersPage({ me }: { me: User }) {
  const [users, setUsers] = useState<User[]>([]);
  const [form, setForm] = useState({ username: "", password: "", role: "staff" as Role });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = () => api.users().then(setUsers, (e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      const u = await api.createUser(form.username, form.password, form.role);
      setNotice(`Added ${u.username}`);
      setForm({ username: "", password: "", role: "staff" });
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async (u: User) => {
    if (!confirm(`Remove ${u.username}? They will be signed out.`)) return;
    try {
      await api.deleteUser(u.id);
      setNotice(`Removed ${u.username}`);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="narrow">
      <header className="page-head">
        <div>
          <h1>Users</h1>
          <p className="sub">Staff can manage records. Admins can also manage users.</p>
        </div>
      </header>
      {notice && <p className="notice" role="status">{notice}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <form className="panel form-grid" onSubmit={create}>
        <div className="panel-title full">Add a user</div>
        <label>Username<input required minLength={3} autoComplete="off" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></label>
        <label>Password<input required minLength={8} type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></label>
        <label>
          Role
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            <option value="staff">Staff</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <div className="form-actions">
          <button className="btn primary">Add user</button>
        </div>
      </form>

      <div className="panel">
        <table className="table">
          <thead>
            <tr><th>Username</th><th>Role</th><th><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.username}{u.id === me.id && <span className="muted"> · you</span>}</td>
                <td className="muted">{u.role === "admin" ? "Admin" : "Staff"}</td>
                <td className="row-actions">
                  {u.id !== me.id && <button className="link danger" onClick={() => remove(u)}>Remove</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
