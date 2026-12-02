import { useRef, useMemo, useCallback, useEffect } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useBlueprint } from '../../context/BlueprintContext';
import CustomBlueprintNode from './CustomBlueprintNode';
import CustomBlueprintEdge from './CustomBlueprintEdge';
import DynamicRegions from '../intelligence/DynamicRegions';
import { blueprintToFlow } from '../../utils/blueprintMapper';

const nodeTypes = { blueprintNode: CustomBlueprintNode };
const edgeTypes = { blueprintEdge: CustomBlueprintEdge };

export default function BlueprintWorkspace() {
  const reactFlowWrapper = useRef(null);
  const { screenToFlowPosition, setCenter, fitView } = useReactFlow();

  const {
    definition,
    layout,
    validation,
    selectedNodeId,
    selectedEdgeId,
    setSelectedNodeId,
    setSelectedEdgeId,
    addComponent,
    addConnection,
    updateCanvasLayout,
    registerFocusCallback,
  } = useBlueprint();

  const flowData = useMemo(() => {
    const mapped = blueprintToFlow(definition, layout, validation);
    return {
      nodes: mapped.nodes.map((n) => ({ ...n, selected: n.id === selectedNodeId })),
      edges: mapped.edges.map((e) => ({ ...e, selected: e.id === selectedEdgeId })),
      viewport: mapped.viewport,
    };
  }, [definition, layout, validation, selectedNodeId, selectedEdgeId]);

  useEffect(() => {
    registerFocusCallback((nodeId) => {
      const targetNode = flowData.nodes.find((n) => n.id === nodeId);
      if (targetNode) {
        setCenter(targetNode.position.x + 120, targetNode.position.y + 70, {
          zoom: 1,
          duration: 350,
        });
      }
    });
  }, [flowData.nodes, registerFocusCallback, setCenter]);

  const onNodesChange = useCallback(
    (changes) => {
      let positionChanged = false;
      const nextNodesLayout = { ...(layout?.nodes || {}) };

      for (const change of changes) {
        if (change.type === 'position' && change.position) {
          positionChanged = true;
          nextNodesLayout[change.id] = {
            x: Math.round(change.position.x),
            y: Math.round(change.position.y),
          };
        }
      }

      if (positionChanged) {
        updateCanvasLayout({
          nodes: nextNodesLayout,
          viewport: layout?.viewport || { x: 0, y: 0, zoom: 0.9 },
        });
      }
    },
    [layout, updateCanvasLayout]
  );

  const onMoveEnd = useCallback(
    (_event, nextViewport) => {
      updateCanvasLayout({
        nodes: layout?.nodes || {},
        viewport: {
          x: Math.round(nextViewport.x),
          y: Math.round(nextViewport.y),
          zoom: Number(nextViewport.zoom.toFixed(2)),
        },
      });
    },
    [layout, updateCanvasLayout]
  );

  const onConnect = useCallback(
    (params) => {
      if (params.source && params.target) {
        addConnection({ source: params.source, target: params.target });
      }
    },
    [addConnection]
  );

  const onNodeClick = useCallback(
    (_event, node) => {
      setSelectedEdgeId(null);
      setSelectedNodeId(node.id);
    },
    [setSelectedEdgeId, setSelectedNodeId]
  );

  const onEdgeClick = useCallback(
    (_event, edge) => {
      setSelectedNodeId(null);
      setSelectedEdgeId(edge.id);
    },
    [setSelectedEdgeId, setSelectedNodeId]
  );

  const onPaneClick = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, [setSelectedEdgeId, setSelectedNodeId]);

  const onDragOver = useCallback((event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (event) => {
      event.preventDefault();
      const kind = event.dataTransfer.getData('application/reactflow');
      if (!kind) return;

      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      addComponent(kind, position);
    },
    [addComponent, screenToFlowPosition]
  );

  return (
    <div
      ref={reactFlowWrapper}
      style={{ width: '100%', height: '100%', minHeight: 360 }}
      className="w-full h-full relative bg-drafting-table"
    >
      <ReactFlow
        style={{ width: '100%', height: '100%' }}
        nodes={flowData.nodes}
        edges={flowData.edges}
        onNodesChange={onNodesChange}
        onConnect={onConnect}
        onNodeClick={onNodeClick}
        onEdgeClick={onEdgeClick}
        onPaneClick={onPaneClick}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onMoveEnd={onMoveEnd}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        className="w-full h-full"
        defaultEdgeOptions={{
          type: 'blueprintEdge',
        }}
      >
        <DynamicRegions />
        <Background variant="dots" gap={22} size={1} color="#c5c5c5" />
        <Controls className="!bg-white !border !border-enerblock-dark/20 !rounded-none !shadow-sm" />
      </ReactFlow>

      <button
        type="button"
        onClick={() => fitView({ padding: 0.2, duration: 300 })}
        className="absolute top-3 right-3 z-10 bg-white/95 border border-enerblock-dark/20 px-2.5 py-1 mono text-[10px] font-bold uppercase text-enerblock-dark hover:bg-enerblock-dark hover:text-white transition-colors cursor-pointer"
      >
        Fit View
      </button>
    </div>
  );
}
