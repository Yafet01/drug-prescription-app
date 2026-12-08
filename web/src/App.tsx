import { useEffect, useState } from "react";
import { api, type ModelInfo, type User } from "./api";
import { AboutPage } from "./pages/AboutPage";
import { ExplorePage } from "./pages/ExplorePage";
import { ForecastPage } from "./pages/ForecastPage";
import { ModelPage } from "./pages/ModelPage";
import { PredictPage } from "./pages/PredictPage";
import { RecordsPage } from "./pages/RecordsPage";
import { SignInPage } from "./pages/SignInPage";
import { UsersPage } from "./pages/UsersPage";

type Route = "forecast" | "predict" | "explore" | "model" | "records" | "users" | "about" | "signin";
const ROUTES: Route[] = ["forecast", "predict", "explore", "model", "records", "users", "about", "signin"];
const TITLES: Record<Route, string> = {
  forecast: "Forecast", predict: "Predict", explore: "Explore", model: "Model",
  records: "Records", users: "Users", about: "Help", signin: "Sign in",
};
const current = (): Route => {
  const r = location.hash.replace("#/", "").split("?")[0] as Route;
  return ROUTES.includes(r) ? r : "forecast";
};

export function App() {
  const [route, setRoute] = useState<Route>(current);
  const [user, setUser] = useState<User | null>(null);
  const [checked, setChecked] = useState(false);
  const [model, setModel] = useState<ModelInfo | null>(null);

  useEffect(() => {
    const onHash = () => setRoute(current());
    addEventListener("hashchange", onHash);
    api.me().then(setUser, () => setUser(null)).finally(() => setChecked(true));
    api.model().then(setModel, () => {});
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.title = `${TITLES[route]} · Medicine demand forecast`;
  }, [route]);

  const go = (r: Route) => (location.hash = `#/${r}`);
  const signOut = async () => {
    await api.logout();
    setUser(null);
    go("forecast");
  };

  const needsUser = route === "records" || route === "users";
  let page;
  if (needsUser && !checked) page = null;
  else if (route === "signin" || (needsUser && !user))
    page = user ? <p className="muted">Signed in as {user.username}.</p> : (
      <SignInPage onSignedIn={(u) => { setUser(u); go(route === "signin" ? "records" : route); }} />
    );
  else if (route === "records") page = <RecordsPage wetMonths={model?.wet_months ?? []} />;
  else if (route === "users")
    page = user?.role === "admin" ? <UsersPage me={user} /> : <p className="error">Only an admin can manage users.</p>;
  else if (route === "model") page = <ModelPage model={model} />;
  else if (route === "predict") page = <PredictPage model={model} />;
  else if (route === "explore") page = <ExplorePage model={model} />;
  else if (route === "about") page = <AboutPage model={model} />;
  else page = <ForecastPage model={model} />;

  const link = (r: Route, label: string) => (
    <a href={`#/${r}`} aria-current={route === r ? "page" : undefined}>{label}</a>
  );

  return (
    <>
      <header className="topbar">
        <a className="brand" href="#/forecast">
          <svg width="20" height="20" viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="8" fill="currentColor" /><path d="M7 21l6-6 4 4 8-8" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="brand-text">Medicine demand</span>
        </a>
        <nav>
          {link("forecast", "Forecast")}
          {link("predict", "Predict")}
          {link("explore", "Explore")}
          {link("model", "Model")}
          {link("records", "Records")}
          {user?.role === "admin" && link("users", "Users")}
          {link("about", "Help")}
        </nav>
        <div className="account">
          {user ? (
            <>
              <span className="muted">{user.username}</span>
              <button className="link" onClick={signOut}>Sign out</button>
            </>
          ) : (
            <a href="#/signin">Sign in</a>
          )}
        </div>
      </header>
      <main className="page">{page}</main>
    </>
  );
}
