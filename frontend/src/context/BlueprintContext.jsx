import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
  useMemo,
} from 'react';
import {
  getAuthToken,
  getCurrentProjectId,
  listBlueprints,
  getLatestBlueprint,
  getBlueprintVersion,
  saveBlueprint,
  updateBlueprintLayout,
  validateBlueprintRemote,
  approveBlueprint,
  getBlueprintArtifacts,
} from '../services/api';
import {
  createStarterBlueprint,
  createDefaultComponent,
  createDefaultLayout,
  normalizeLayoutForDefinition,
  inferConnectionPurpose,
  applyValidationPatch,
  runClientValidation,
} from '../utils/blueprintMapper';

const BlueprintContext = createContext(null);

// eslint-disable-next-line react-refresh/only-export-components
export const useBlueprint = () => useContext(BlueprintContext);

export const BlueprintProvider = ({ children }) => {
  const [projectId, setProjectId] = useState(() => getCurrentProjectId() || '');
  const [versions, setVersions] = useState([]);
  const [revision, setRevision] = useState(null);
  const [definition, setDefinition] = useState(null);
  const [layout, setLayout] = useState({ nodes: {}, viewport: { x: 0, y: 0, zoom: 0.9 } });
  const [validation, setValidation] = useState(() => runClientValidation(null));
  const [artifacts, setArtifacts] = useState([]);

  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirtyDefinition, setDirtyDefinition] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const validationTimerRef = useRef(null);
  const layoutSaveTimerRef = useRef(null);
  const focusCallbackRef = useRef(null);

  const isLocked = revision?.status === 'approved' || revision?.status === 'deployed';

  const triggerValidationSoon = useCallback((nextDefinition) => {
    if (validationTimerRef.current) {
      clearTimeout(validationTimerRef.current);
    }
    validationTimerRef.current = setTimeout(() => {
      setValidation(runClientValidation(nextDefinition));
    }, 300);
  }, []);

  const refreshArtifacts = useCallback(async (targetProjectId, versionNum) => {
    try {
      const list = await getBlueprintArtifacts(targetProjectId, versionNum);
      setArtifacts(Array.isArray(list) ? list : []);
    } catch {
      setArtifacts([]);
    }
  }, []);

  const applyRevisionPayload = useCallback(
    async (rev, targetProjectId) => {
      const def = rev.definition;
      const normLayout = normalizeLayoutForDefinition(def, rev.layout);
      setRevision(rev);
      setDefinition(def);
      setLayout(normLayout);
      setDirtyDefinition(false);
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
      setValidation(runClientValidation(def));

      if (rev.status === 'approved' || rev.status === 'deployed') {
        await refreshArtifacts(targetProjectId, rev.version);
      } else {
        setArtifacts([]);
      }
    },
    [refreshArtifacts]
  );

  const loadProjectBlueprint = useCallback(
    async (targetProjectId, preferredVersion = null) => {
      const token = getAuthToken();
      setProjectId(targetProjectId || '');

      if (!token || !targetProjectId) {
        const starter = createStarterBlueprint('local-preview', 1);
        setVersions([]);
        setRevision(null);
        setDefinition(starter);
        setLayout(createDefaultLayout(starter));
        setValidation(runClientValidation(starter));
        setArtifacts([]);
        setDirtyDefinition(false);
        setError('');
        return;
      }

      setLoading(true);
      setError('');
      setNotice('');

      try {
        const versionRows = await listBlueprints(targetProjectId);
        const list = Array.isArray(versionRows) ? versionRows : [];
        setVersions(list);

        if (list.length === 0) {
          const starter = createStarterBlueprint(targetProjectId, 1);
          setRevision(null);
          setDefinition(starter);
          setLayout(createDefaultLayout(starter));
          setValidation(runClientValidation(starter));
          setArtifacts([]);
          setDirtyDefinition(true);
          setNotice('No saved blueprint yet — start editing this starter or run code analysis in Step 1.');
          return;
        }

        const rev = preferredVersion
          ? await getBlueprintVersion(targetProjectId, preferredVersion)
          : await getLatestBlueprint(targetProjectId);

        await applyRevisionPayload(rev, targetProjectId);
      } catch (err) {
        setError(err.message || 'Failed to load blueprint');
      } finally {
        setLoading(false);
      }
    },
    [applyRevisionPayload]
  );

  useEffect(() => {
    const syncProject = () => {
      const nextId = getCurrentProjectId() || '';
      loadProjectBlueprint(nextId);
    };
    syncProject();
    window.addEventListener('blueops-project-changed', syncProject);
    window.addEventListener('blueops-auth-changed', syncProject);
    return () => {
      window.removeEventListener('blueops-project-changed', syncProject);
      window.removeEventListener('blueops-auth-changed', syncProject);
      if (validationTimerRef.current) clearTimeout(validationTimerRef.current);
      if (layoutSaveTimerRef.current) clearTimeout(layoutSaveTimerRef.current);
    };
  }, [loadProjectBlueprint]);

  const mutateDefinition = useCallback(
    (updater) => {
      setDefinition((prev) => {
        if (!prev) return prev;
        const next = typeof updater === 'function' ? updater(prev) : updater;
        setDirtyDefinition(true);
        setLayout((prevLayout) => normalizeLayoutForDefinition(next, prevLayout));
        triggerValidationSoon(next);
        return next;
      });
    },
    [triggerValidationSoon]
  );

  const addComponent = useCallback(
    (kind, position = null) => {
      if (!definition) return null;
      const newComp = createDefaultComponent(kind, definition.components);
      mutateDefinition((prev) => ({
        ...prev,
        components: [...prev.components, newComp],
      }));
      if (position) {
        setLayout((prev) => ({
          ...prev,
          nodes: {
            ...prev.nodes,
            [newComp.id]: { x: Math.round(position.x), y: Math.round(position.y) },
          },
        }));
      }
      setSelectedEdgeId(null);
      setSelectedNodeId(newComp.id);
      return newComp;
    },
    [definition, mutateDefinition]
  );

  const updateComponent = useCallback(
    (componentId, patchOrUpdater) => {
      mutateDefinition((prev) => ({
        ...prev,
        components: prev.components.map((comp) => {
          if (comp.id !== componentId) return comp;
          return typeof patchOrUpdater === 'function'
            ? patchOrUpdater(comp)
            : { ...comp, ...patchOrUpdater };
        }),
      }));
    },
    [mutateDefinition]
  );

  const deleteComponent = useCallback(
    (componentId) => {
      mutateDefinition((prev) => ({
        ...prev,
        components: prev.components
          .filter((c) => c.id !== componentId)
          .map((c) => ({
            ...c,
            dependsOn: (c.dependsOn || []).filter((dep) => dep !== componentId),
          })),
        connections: prev.connections.filter(
          (conn) => conn.from !== componentId && conn.to !== componentId
        ),
      }));
      if (selectedNodeId === componentId) {
        setSelectedNodeId(null);
      }
    },
    [mutateDefinition, selectedNodeId]
  );

  const addConnection = useCallback(
    ({ source, target, purpose }) => {
      if (!definition || !source || !target || source === target) return null;
      const alreadyExists = definition.connections.some(
        (c) => c.from === source && c.to === target
      );
      if (alreadyExists) return null;

      const sourceComp = definition.components.find((c) => c.id === source);
      const targetComp = definition.components.find((c) => c.id === target);
      const resolvedPurpose = purpose || inferConnectionPurpose(sourceComp, targetComp);
      const existingIds = new Set(definition.connections.map((c) => c.id));
      let idx = 1;
      let id = `conn-${source}-${target}`.slice(0, 48);
      while (existingIds.has(id)) {
        idx += 1;
        id = `conn-${source}-${target}-${idx}`.slice(0, 48);
      }

      const newConn = {
        id,
        from: source,
        to: target,
        purpose: resolvedPurpose,
        reason: `${sourceComp?.label || source} connects to ${targetComp?.label || target}.`,
      };

      mutateDefinition((prev) => ({
        ...prev,
        connections: [...prev.connections, newConn],
      }));
      setSelectedNodeId(null);
      setSelectedEdgeId(newConn.id);
      return newConn;
    },
    [definition, mutateDefinition]
  );

  const updateConnection = useCallback(
    (connectionId, patch) => {
      mutateDefinition((prev) => ({
        ...prev,
        connections: prev.connections.map((conn) =>
          conn.id === connectionId ? { ...conn, ...patch } : conn
        ),
      }));
    },
    [mutateDefinition]
  );

  const deleteConnection = useCallback(
    (connectionId) => {
      mutateDefinition((prev) => ({
        ...prev,
        connections: prev.connections.filter((conn) => conn.id !== connectionId),
      }));
      if (selectedEdgeId === connectionId) {
        setSelectedEdgeId(null);
      }
    },
    [mutateDefinition, selectedEdgeId]
  );

  const updateRequirements = useCallback(
    (patch) => {
      mutateDefinition((prev) => ({
        ...prev,
        requirements: { ...prev.requirements, ...patch },
      }));
    },
    [mutateDefinition]
  );

  const updateBlueprintMeta = useCallback(
    (patch) => {
      mutateDefinition((prev) => ({ ...prev, ...patch }));
    },
    [mutateDefinition]
  );

  const applyIssueFix = useCallback(
    (issue) => {
      if (!issue?.fix?.patch) return;
      mutateDefinition((prev) => applyValidationPatch(prev, issue));
      if (issue.target?.type === 'component') {
        setSelectedEdgeId(null);
        setSelectedNodeId(issue.target.id);
      } else if (issue.target?.type === 'connection') {
        setSelectedNodeId(null);
        setSelectedEdgeId(issue.target.id);
      }
      setNotice(`Applied quick fix: ${issue.fix.label}`);
    },
    [mutateDefinition]
  );

  const updateCanvasLayout = useCallback(
    (nextLayout, { persist = true } = {}) => {
      setLayout(nextLayout);
      if (!persist || !getAuthToken() || !projectId || !revision || isLocked || dirtyDefinition) {
        return;
      }

      if (layoutSaveTimerRef.current) {
        clearTimeout(layoutSaveTimerRef.current);
      }

      const targetVersion = revision.version;
      layoutSaveTimerRef.current = setTimeout(async () => {
        try {
          await updateBlueprintLayout(projectId, targetVersion, nextLayout);
        } catch {
          // Non-fatal; layout will also persist on next Save Draft.
        }
      }, 650);
    },
    [projectId, revision, isLocked, dirtyDefinition]
  );

  const saveDraft = useCallback(
    async (customDefinition = null) => {
      const targetDef = customDefinition || definition;
      if (!targetDef) return null;
      if (!getAuthToken() || !projectId) {
        setError('Please login and select a project to save changes.');
        return null;
      }

      setSaving(true);
      setError('');
      try {
        const nextVersionHint =
          revision && (revision.status === 'approved' || revision.status === 'deployed' || revision.status === 'validated')
            ? revision.version + 1
            : targetDef.version || 1;

        const payloadDef = {
          ...targetDef,
          projectId,
          version: nextVersionHint,
        };

        const saved = await saveBlueprint(projectId, {
          definition: payloadDef,
          layout,
        });

        const versionRows = await listBlueprints(projectId);
        setVersions(Array.isArray(versionRows) ? versionRows : []);
        await applyRevisionPayload(saved, projectId);
        setNotice(
          revision && saved.version > revision.version
            ? `Saved new draft v${saved.version} (previous version preserved immutably).`
            : `Saved draft v${saved.version}.`
        );
        return saved;
      } catch (err) {
        setError(err.message || 'Failed to save draft');
        return null;
      } finally {
        setSaving(false);
      }
    },
    [definition, projectId, revision, layout, applyRevisionPayload]
  );

  const runServerValidate = useCallback(async () => {
    if (!projectId || !getAuthToken()) {
      setError('Please login and select a project first.');
      return null;
    }

    setSaving(true);
    setError('');
    try {
      let currentRev = revision;
      if (!currentRev || dirtyDefinition) {
        currentRev = await saveDraft();
        if (!currentRev) return null;
      }

      const res = await validateBlueprintRemote(projectId, currentRev.version);
      if (res?.validation) {
        setValidation(res.validation);
      }
      if (res?.revision) {
        const versionRows = await listBlueprints(projectId);
        setVersions(Array.isArray(versionRows) ? versionRows : []);
        setRevision(res.revision);
      }
      setNotice(
        res?.validation?.valid
          ? `Version v${currentRev.version} validated with 0 errors.`
          : `Validation finished with ${res?.validation?.errorCount || 0} errors.`
      );
      return res;
    } catch (err) {
      setError(err.message || 'Validation failed');
      return null;
    } finally {
      setSaving(false);
    }
  }, [projectId, revision, dirtyDefinition, saveDraft]);

  const approveCurrentVersion = useCallback(
    async ({ acknowledgeWarnings = false } = {}) => {
      if (!projectId || !getAuthToken()) {
        setError('Please login and select a project first.');
        return null;
      }

      setSaving(true);
      setError('');
      try {
        let currentRev = revision;
        if (!currentRev || dirtyDefinition) {
          currentRev = await saveDraft();
          if (!currentRev) return null;
        }

        const res = await approveBlueprint(projectId, currentRev.version, {
          acknowledgeWarnings,
        });
        const versionRows = await listBlueprints(projectId);
        setVersions(Array.isArray(versionRows) ? versionRows : []);
        if (res?.revision) {
          await applyRevisionPayload(res.revision, projectId);
        }
        if (Array.isArray(res?.artifacts)) {
          setArtifacts(res.artifacts);
        }
        if (res?.validation) {
          setValidation(res.validation);
        }
        setNotice(`Approved v${currentRev.version} and generated deployment artifacts.`);
        return res;
      } catch (err) {
        setError(err.message || 'Approval blocked');
        return null;
      } finally {
        setSaving(false);
      }
    },
    [projectId, revision, dirtyDefinition, saveDraft, applyRevisionPayload]
  );

  const focusTarget = useCallback((target) => {
    if (!target) return;
    if (target.type === 'component') {
      setSelectedEdgeId(null);
      setSelectedNodeId(target.id);
      focusCallbackRef.current?.(target.id);
    } else if (target.type === 'connection') {
      setSelectedNodeId(null);
      setSelectedEdgeId(target.id);
    }
  }, []);

  const registerFocusCallback = useCallback((fn) => {
    focusCallbackRef.current = fn;
  }, []);

  const value = useMemo(
    () => ({
      projectId,
      versions,
      revision,
      definition,
      layout,
      validation,
      artifacts,
      isLocked,
      dirtyDefinition,
      loading,
      saving,
      error,
      notice,
      selectedNodeId,
      selectedEdgeId,
      setSelectedNodeId,
      setSelectedEdgeId,
      setError,
      setNotice,
      loadProjectBlueprint,
      addComponent,
      updateComponent,
      deleteComponent,
      addConnection,
      updateConnection,
      deleteConnection,
      updateRequirements,
      updateBlueprintMeta,
      applyIssueFix,
      updateCanvasLayout,
      saveDraft,
      runServerValidate,
      approveCurrentVersion,
      focusTarget,
      registerFocusCallback,
      refreshArtifacts,
    }),
    [
      projectId,
      versions,
      revision,
      definition,
      layout,
      validation,
      artifacts,
      isLocked,
      dirtyDefinition,
      loading,
      saving,
      error,
      notice,
      selectedNodeId,
      selectedEdgeId,
      loadProjectBlueprint,
      addComponent,
      updateComponent,
      deleteComponent,
      addConnection,
      updateConnection,
      deleteConnection,
      updateRequirements,
      updateBlueprintMeta,
      applyIssueFix,
      updateCanvasLayout,
      saveDraft,
      runServerValidate,
      approveCurrentVersion,
      focusTarget,
      registerFocusCallback,
      refreshArtifacts,
    ]
  );

  return <BlueprintContext.Provider value={value}>{children}</BlueprintContext.Provider>;
};
