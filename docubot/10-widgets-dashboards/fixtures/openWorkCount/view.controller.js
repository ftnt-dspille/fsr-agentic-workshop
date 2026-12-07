/* Copyright start
   MIT License
   Copyright (c) 2026 Your Team
   Copyright end */
"use strict";
(function () {
  angular.module("cybersponse").controller("openWorkCount101DevCtrl", openWorkCount101DevCtrl);

  openWorkCount101DevCtrl.$inject = ["$scope", "$http", "$timeout", "$window", "$q", "API", "config"];

  function openWorkCount101DevCtrl($scope, $http, $timeout, $window, $q, API, config) {
    var pass = 0;
    $scope.title = (config && config.title) || "Open Work";
    $scope.loading = true;
    $scope.needsConfig = false;
    $scope.total = null;
    $scope.rows = [];
    $scope.failed = 0;
    $scope.refresh = refresh;

    function whenLogic(done, tries) {
      var logic = $window.OpenWorkCountLogic;
      if (logic) return done(logic);
      if ((tries || 0) > 50) { $scope.loading = false; $scope.rows = []; $scope.total = null; return; }
      $timeout(function () { whenLogic(done, (tries || 0) + 1); }, 100);
    }

    function refresh() {
      whenLogic(function (logic) {
        var cfg = logic.normalizeConfig(config);
        $scope.title = cfg.title;
        $scope.needsConfig = cfg.sources.length === 0;
        if ($scope.needsConfig) { $scope.loading = false; return; }
        var mine = ++pass;
        $scope.loading = true;
        $q.all(cfg.sources.map(function (src) {
          return $http.post(API.QUERY + src.module, logic.buildCountQuery(src)).then(
            function (resp) { return { module: src.module, count: logic.parseCount(resp), error: "" }; },
            function (err) { return { module: src.module, count: null, error: logic.describeError(err || {}) }; }
          );
        })).then(function (rows) {
          if (mine !== pass) return;
          $scope.rows = rows;
          var sum = logic.sumCounts(rows.map(function (r) { return r.count; }));
          $scope.total = sum.total;
          $scope.failed = sum.failed;
          $scope.loading = false;
        });
      });
    }

    refresh();
  }
})();
