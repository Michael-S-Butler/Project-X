// The preview build (EXPO_PUBLIC_DEMO=1) is one page with one bundle, so it can be
// hosted from any folder. Normal builds use app.json unchanged.
module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_DEMO !== "1") return config;
  return {
    ...config,
    web: { ...config.web, output: "single" },
    plugins: config.plugins.map((p) => (p === "expo-router" ? ["expo-router", { asyncRoutes: false }] : p)),
  };
};
