import { useEffect, useMemo, useState } from "react";
import { api, thisMonth, type ModelInfo, type User } from "./api";
import { AboutPage } from "./pages/AboutPage";
import { ExplorePage } from "./pages/ExplorePage";
import { ForecastPage } from "./pages/ForecastPage";
import { ModelPage } from "./pages/ModelPage";
import { OrderPage } from "./pages/OrderPage";
import { PredictPage } from "./pages/PredictPage";
import { RecordsPage } from "./pages/RecordsPage";
import { SignInPage } from "./pages/SignInPage";
import { UsersPage } from "./pages/UsersPage";
import { YourDataPage } from "./pages/YourDataPage";
import { loadOwn, ownSource, sampleSource, saveOwn, type OwnFile } from "./source";
import { analyse } from "./yourData";

type Route = "forecast" | "order" | "predict" | "explore" | "yourdata" | "model" | "records" | "users" | "about" | "signin";
const ROUTES: Route[] = ["forecast", "order", "predict", "explore", "yourdata", "model", "records", "users", "about", "signin"];
const TITLES: Record<Route, string> = {
  forecast: "Forecast", order: "Order", predict: "Predict", explore: "Explore", yourdata: "Your data", model: "Model",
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
  const [own, setOwn] = useState<OwnFile | null>(loadOwn);
  const result = useMemo(() => (own ? analyse(own, thisMonth()) : null), [own]);
  const source = useMemo(() => (own && result ? ownSource(own, result) : sampleSource), [own, result]);
  const loadFile = (next: OwnFile | null) => {
    saveOwn(next);
    setOwn(next);
  };

  useEffect(() => {
    const onHash = () => setRoute(current());
    addEventListener("hashchange", onHash);
    const onSignedOut = () => setUser(null);
    addEventListener("signed-out", onSignedOut);
    api.me().then(setUser, () => setUser(null)).finally(() => setChecked(true));
    api.model().then(setModel, () => {});
    return () => {
      removeEventListener("hashchange", onHash);
      removeEventListener("signed-out", onSignedOut);
    };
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
  else if (route === "predict") page = <PredictPage key={own?.file ?? ""} model={model} source={source} result={source.own ? result : null} />;
  else if (route === "order") page = <OrderPage key={own?.file ?? ""} source={source} />;
  else if (route === "explore") page = <ExplorePage key={own?.file ?? ""} model={model} source={source} />;
  else if (route === "yourdata") page = <YourDataPage own={own} result={result} onLoad={loadFile} />;
  else if (route === "about") page = <AboutPage model={model} />;
  else page = <ForecastPage key={own?.file ?? ""} model={model} source={source} result={source.own ? result : null} />;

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
          {link("order", "Order")}
          {link("predict", "Predict")}
          {link("explore", "Explore")}
          {link("yourdata", "Your data")}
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
      <main className="page">
        {source.own && ["forecast", "order", "predict", "explore"].includes(route) && (
          <p className="notice banner">
            <span>Showing your file <b>{own!.file}</b></span>
            <span><a href="#/yourdata">Change</a> · <button className="link" onClick={() => loadFile(null)}>Back to the sample</button></span>
          </p>
        )}
        {source.own && ["model", "records"].includes(route) && (
          <p className="notice banner"><span>This page still uses the clinic sample, not your file.</span></p>
        )}
        {page}
      </main>
    </>
  );
}
