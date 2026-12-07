/* Copyright start
   MIT License
   Copyright (c) 2026 Your Team
   Copyright end */
"use strict";
(function () {
  angular.module("cybersponse").controller("editOpenWorkCount101DevCtrl", editOpenWorkCount101DevCtrl);

  editOpenWorkCount101DevCtrl.$inject = ["$scope", "$state", "$timeout", "$uibModalInstance", "appModulesService", "Entity", "config"];

  function editOpenWorkCount101DevCtrl($scope, $state, $timeout, $uibModalInstance, appModulesService, Entity, config) {
    $scope.page = $state && $state.params ? $state.params.page : undefined;
    $scope.config = angular.extend({ title: "" }, config);
    delete $scope.config.sources; // the live copy lives in $scope.sources; rebuilt on save
    $scope.modules = [];
    // working copies; field metadata stays OUT of the saved config
    $scope.sources = (Array.isArray(config && config.sources) && config.sources.length
      ? angular.copy(config.sources)
      : [{ module: null, query: { logic: "AND", filters: [] } }]);
    $scope.fieldSets = {};

    function emptySet() { return { fields: {}, fieldsArray: [], error: "" }; }

    $scope.loadFields = function (index) {
      var src = $scope.sources[index];
      if (!src || !src.module) { $scope.fieldSets[index] = emptySet(); return $q_resolve(); }
      $scope.fieldSets[index] = $scope.fieldSets[index] || emptySet();
      $scope.fieldSets[index].error = "";
      var entity = new Entity(src.module);
      return entity.loadFields().then(
        function () {
          $scope.fieldSets[index].fields = entity.fields;
          $scope.fieldSets[index].fieldsArray = entity.getFormFieldsArray();
          $timeout(function () { $scope.$broadcast("conditional:fieldListChanged"); }, 0);
        },
        function () {
          $scope.fieldSets[index].fields = {};
          $scope.fieldSets[index].fieldsArray = [];
          $scope.fieldSets[index].error = "The fields of this module could not be loaded.";
        }
      );
    };
    function $q_resolve() { return { then: function (cb) { cb && cb(); } }; }

    $scope.onModuleChange = function (index) {
      $scope.sources[index].query = { logic: "AND", filters: [] };
      $scope.loadFields(index);
    };
    $scope.addSource = function () {
      $scope.sources.push({ module: null, query: { logic: "AND", filters: [] } });
      $scope.fieldSets[$scope.sources.length - 1] = emptySet();
    };
    $scope.removeSource = function (index) {
      $scope.sources.splice(index, 1);
      var next = {};
      Object.keys($scope.fieldSets).forEach(function (k) {
        var i = Number(k);
        if (i < index) next[i] = $scope.fieldSets[k];
        else if (i > index) next[i - 1] = $scope.fieldSets[k];
      });
      $scope.fieldSets = next;
    };

    $scope.canSave = function () {
      return $scope.sources.length > 0 && $scope.sources.every(function (s) { return !!s.module; });
    };
    $scope.save = function () {
      if (!$scope.canSave()) return;
      var out = angular.extend({}, $scope.config, {
        sources: $scope.sources.map(function (s) { return { module: s.module, query: s.query }; }),
      });
      $uibModalInstance.close(out);
    };
    $scope.cancel = function () { $uibModalInstance.dismiss("cancel"); };

    appModulesService.load(true).then(function (mods) {
      $scope.modules = (mods || []).filter(function (m) { return m && m.type && !m.system; });
      $scope.sources.forEach(function (_, i) { $scope.loadFields(i); });
    });
  }
})();
