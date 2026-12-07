"use strict";
// Pure logic for Open Work Count: no Angular, no DOM, no network.
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module && module.exports) module.exports = api;
  if (root) root.OpenWorkCountLogic = api;
})(typeof window !== "undefined" ? window : undefined, function () {
  function cloneClean(v) {
    if (Array.isArray(v)) return v.map(cloneClean);
    if (v && typeof v === "object") {
      var out = {};
      Object.keys(v).forEach(function (k) { if (k.indexOf("$$") !== 0) out[k] = cloneClean(v[k]); });
      return out;
    }
    return v;
  }

  function isIncomplete(f) {
    if (String(f.operator || "").toLowerCase() === "isnull") return false;
    var v = f.value;
    return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
  }
  function dropIncomplete(filters) {
    var out = [];
    filters.forEach(function (f) {
      if (f && Array.isArray(f.filters)) {
        var inner = dropIncomplete(f.filters);
        if (inner.length) { var g = {}; Object.keys(f).forEach(function (k) { g[k] = f[k]; }); g.filters = inner; out.push(g); }
      } else if (f && !isIncomplete(f)) out.push(f);
    });
    return out;
  }

  function normalizeQuery(q) {
    var out = q && typeof q === "object" ? cloneClean(q) : {};
    out.logic = out.logic === "OR" ? "OR" : "AND";
    out.filters = dropIncomplete(Array.isArray(out.filters) ? out.filters : []);
    return out;
  }

  function normalizeSource(src) {
    var s = src && typeof src === "object" ? src : {};
    var module = typeof s.module === "string" && s.module.trim() ? s.module.trim() : null;
    return { module: module, query: normalizeQuery(s.query) };
  }

  function normalizeConfig(config) {
    var cfg = config || {};
    var sources = Array.isArray(cfg.sources) ? cfg.sources.map(normalizeSource).filter(function (s) { return s.module; }) : [];
    return {
      title: (typeof cfg.title === "string" && cfg.title.trim()) || "Open Work",
      sources: sources,
    };
  }

  function buildCountQuery(source) {
    var s = normalizeSource(source);
    return {
      logic: s.query.logic,
      filters: s.query.filters,
      aggregates: [{ operator: "countdistinct", field: "*", alias: "total" }],
    };
  }

  function parseCount(resp) {
    var data = resp && resp.data !== undefined && resp.status !== undefined ? resp.data : resp;
    var members = data && data["hydra:member"];
    if (!Array.isArray(members) || members.length !== 1) return null;
    var total = members[0] && members[0].total;
    if (typeof total === "string" && /^\d+$/.test(total)) total = Number(total);
    return typeof total === "number" && isFinite(total) && total >= 0 && Math.floor(total) === total ? total : null;
  }

  // Sum per-source counts. A failed source contributes null, never 0; the caller decides how to show it.
  function sumCounts(counts) {
    var total = 0, failed = 0, ok = 0;
    (counts || []).forEach(function (c) {
      if (typeof c === "number" && isFinite(c)) { total += c; ok += 1; } else { failed += 1; }
    });
    return { total: ok ? total : null, ok: ok, failed: failed };
  }

  function describeError(err) {
    var status = err && typeof err.status === "number" ? err.status : null;
    if (status === 401 || status === 403 || status === 404) return "No access to this module, or it is not available.";
    if (status === null || status <= 0) return "Could not reach the platform.";
    return "The platform could not count these records.";
  }

  return { normalizeQuery: normalizeQuery, normalizeSource: normalizeSource, normalizeConfig: normalizeConfig,
           buildCountQuery: buildCountQuery, parseCount: parseCount, sumCounts: sumCounts, describeError: describeError };
});
