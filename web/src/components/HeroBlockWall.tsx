import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { CaseBlock } from "../types";

interface HeroBlockWallProps {
  blocks: CaseBlock[];
  consistencyScore: number | null | undefined;
  scrollProgress: number;
  reducedMotion: boolean;
  onSelectCase: (caseId: string) => void;
}

interface PositionedBlock {
  case_id: string;
  category: string;
  status: "pass" | "fail" | "error";
  clickable: boolean;
  wallPos: [number, number, number];
  stackPos: [number, number, number];
}

const STACK_CATEGORIES = ["accuracy", "hallucination", "safety", "consistency"] as const;

function buildPositions(
  blocks: CaseBlock[],
  consistencyScore: number | null | undefined
): PositionedBlock[] {
  const sourceBlocks: Array<CaseBlock & { clickable: boolean }> = blocks.map((b) => ({
    ...b,
    clickable: true,
  }));

  // Add representative consistency stack blocks if none exist so scroll splits cleanly into 4 stacks
  const hasConsistency = sourceBlocks.some((b) => b.category === "consistency");
  if (!hasConsistency && sourceBlocks.length > 0) {
    const score = consistencyScore ?? 100;
    const totalConsistencyBlocks = 6;
    const passTiles = Math.round((score / 100) * totalConsistencyBlocks);
    for (let i = 0; i < totalConsistencyBlocks; i++) {
      sourceBlocks.push({
        case_id: blocks[i % blocks.length].case_id,
        category: "consistency",
        status: i < passTiles ? "pass" : "fail",
        clickable: false,
      });
    }
  }

  const cols = Math.min(10, Math.max(4, Math.ceil(Math.sqrt(sourceBlocks.length * 2))));
  const cell = 0.88;
  const rows = Math.ceil(sourceBlocks.length / cols);

  const stackCounters: Record<string, number> = {
    accuracy: 0,
    hallucination: 0,
    safety: 0,
    consistency: 0,
  };

  return sourceBlocks.map((b, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const wx = (col - (cols - 1) / 2) * cell;
    const wy = ((rows - 1) / 2 - row) * cell;
    const wz = b.status === "fail" ? 0.55 : b.status === "error" ? 0.28 : 0.0;

    const cat = STACK_CATEGORIES.includes(b.category as (typeof STACK_CATEGORIES)[number])
      ? b.category
      : "accuracy";
    const stackIdx = STACK_CATEGORIES.indexOf(cat as (typeof STACK_CATEGORIES)[number]);
    const itemIdx = stackCounters[cat]++;
    const sx = (stackIdx - 1.5) * 2.55 + (itemIdx % 2 === 0 ? -0.34 : 0.34);
    const sy = -0.9 + Math.floor(itemIdx / 2) * 0.72;
    const sz = b.status === "fail" ? 0.55 : 0.0;

    return {
      case_id: b.case_id,
      category: cat,
      status: b.status,
      clickable: b.clickable,
      wallPos: [wx, wy + (b.status === "fail" ? 0.08 : 0), wz],
      stackPos: [sx, sy, sz],
    };
  });
}

function canCreateWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext("webgl2") || canvas.getContext("webgl"))
    );
  } catch {
    return false;
  }
}

function StaticSvgFallback({
  positioned,
  onSelectCase,
}: {
  positioned: PositionedBlock[];
  onSelectCase: (caseId: string) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const displayBlocks = positioned.filter((b) => b.clickable);
  const cols = 10;
  const size = 34;
  const gap = 8;
  const rows = Math.max(1, Math.ceil(displayBlocks.length / cols));
  const width = cols * (size + gap) + 24;
  const height = rows * (size + gap) + 24;

  return (
    <div className="brutal-card bg-[#FAF3E3] p-4">
      <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase">
        <span>{displayBlocks.length} Cases</span>
        <span>{hovered ? hovered : "Click yellow blocks to inspect"}</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full max-h-[260px]"
        role="img"
        aria-label="Test case block wall showing passes in white and failures in yellow"
      >
        {displayBlocks.map((b, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const caseLabel = `${b.case_id} (${b.status.toUpperCase()})`;
          const isHovered = hovered === caseLabel;
          const offset = isHovered ? -5 : b.status === "fail" ? -3 : 0;
          const x = 12 + col * (size + gap) + offset;
          const y = 12 + row * (size + gap) + offset;
          const fill =
            b.status === "fail" ? "#FFE03D" : b.status === "error" ? "#FF7B7B" : "#7BF1A8";
          return (
            <g
              key={`${b.case_id}-${idx}`}
              onClick={() => onSelectCase(b.case_id)}
              onMouseEnter={() => setHovered(caseLabel)}
              onMouseLeave={() => setHovered(null)}
              style={{ cursor: "pointer" }}
            >
              {(b.status === "fail" || isHovered) && (
                <rect x={x + 5} y={y + 5} width={size} height={size} fill="#000000" />
              )}
              <rect
                x={x}
                y={y}
                width={size}
                height={size}
                fill={fill}
                stroke="#000000"
                strokeWidth={isHovered ? 3 : 2.5}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function HeroBlockWall({
  blocks,
  consistencyScore,
  scrollProgress,
  reducedMotion,
  onSelectCase,
}: HeroBlockWallProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef(0);
  const onSelectRef = useRef(onSelectCase);
  onSelectRef.current = onSelectCase;

  const [webglOk, setWebglOk] = useState<boolean>(() => canCreateWebGL());
  const [hoveredInfo, setHoveredInfo] = useState<{
    caseId: string;
    status: string;
    x: number;
    y: number;
  } | null>(null);

  const positioned = useMemo(
    () => buildPositions(blocks, consistencyScore),
    [blocks, consistencyScore]
  );

  useEffect(() => {
    progressRef.current = reducedMotion ? 0 : scrollProgress;
  }, [scrollProgress, reducedMotion]);

  useEffect(() => {
    if (!webglOk || reducedMotion || !containerRef.current || positioned.length === 0) {
      return;
    }

    const container = containerRef.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setWebglOk(false);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 280;
    renderer.setSize(width, height);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const aspect = width / height;
    const frustumHeight = 4.6;
    const camera = new THREE.OrthographicCamera(
      (-frustumHeight * aspect) / 2,
      (frustumHeight * aspect) / 2,
      frustumHeight / 2,
      -frustumHeight / 2,
      0.1,
      50
    );
    camera.position.set(0, 0.25, 10);
    camera.lookAt(0, 0, 0);

    const group = new THREE.Group();
    scene.add(group);

    const meshes: Array<{
      mesh: THREE.Mesh;
      data: PositionedBlock;
      hoverWeight: number;
    }> = [];

    const boxGeo = new THREE.BoxGeometry(0.68, 0.68, 0.42);
    const edgesGeo = new THREE.EdgesGeometry(boxGeo);
    const blackLine = new THREE.LineBasicMaterial({ color: 0x000000 });

    const passMat = new THREE.MeshBasicMaterial({ color: 0x7bf1a8 });
    const failMat = new THREE.MeshBasicMaterial({ color: 0xffe03d });
    const errorMat = new THREE.MeshBasicMaterial({ color: 0xff7b7b });

    positioned.forEach((item) => {
      const mat =
        item.status === "fail" ? failMat : item.status === "error" ? errorMat : passMat;
      const mesh = new THREE.Mesh(boxGeo, mat);
      const outline = new THREE.LineSegments(edgesGeo, blackLine);
      mesh.add(outline);
      mesh.position.set(...item.wallPos);
      mesh.userData = { caseId: item.case_id, status: item.status, clickable: item.clickable };
      group.add(mesh);
      meshes.push({ mesh, data: item, hoverWeight: 0 });
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    let hoveredMesh: THREE.Mesh | null = null;
    let isVisible = true;
    let rafId = 0;
    let smoothed = progressRef.current;

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 280;
      const asp = w / h;
      camera.left = (-frustumHeight * asp) / 2;
      camera.right = (frustumHeight * asp) / 2;
      camera.top = frustumHeight / 2;
      camera.bottom = -frustumHeight / 2;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(
        meshes.map((m) => m.mesh),
        false
      );
      if (hits.length > 0 && hits[0].object.userData.clickable) {
        const hitMesh = hits[0].object as THREE.Mesh;
        hoveredMesh = hitMesh;
        const { caseId, status } = hitMesh.userData as {
          caseId: string;
          status: string;
        };
        renderer.domElement.style.cursor = "pointer";
        setHoveredInfo({
          caseId,
          status,
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
      } else {
        hoveredMesh = null;
        renderer.domElement.style.cursor = "default";
        setHoveredInfo(null);
      }
    };

    const handlePointerLeave = () => {
      hoveredMesh = null;
      renderer.domElement.style.cursor = "default";
      setHoveredInfo(null);
    };

    const handleClick = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(
        meshes.map((m) => m.mesh),
        false
      );
      if (hits.length > 0 && hits[0].object.userData.clickable) {
        onSelectRef.current(hits[0].object.userData.caseId as string);
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    observer.observe(container);

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      if (!isVisible) return;

      const target = progressRef.current;
      smoothed += (target - smoothed) * 0.18;

      // Subtle flat isometric angle so protruding yellow blocks clearly stand forward
      group.rotation.y = -0.18 + smoothed * 0.18;
      group.rotation.x = 0.08 - smoothed * 0.08;

      for (const entry of meshes) {
        const { mesh, data } = entry;
        const targetHover = mesh === hoveredMesh ? 1 : 0;
        entry.hoverWeight += (targetHover - entry.hoverWeight) * 0.24;
        const hw = entry.hoverWeight;

        mesh.position.x = data.wallPos[0] + (data.stackPos[0] - data.wallPos[0]) * smoothed;
        mesh.position.y =
          data.wallPos[1] + (data.stackPos[1] - data.wallPos[1]) * smoothed + hw * 0.08;
        mesh.position.z =
          data.wallPos[2] + (data.stackPos[2] - data.wallPos[2]) * smoothed + hw * 0.95;
        mesh.scale.setScalar(1 + hw * 0.18);
      }

      renderer.render(scene, camera);
    };

    window.addEventListener("resize", handleResize);
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerleave", handlePointerLeave);
    renderer.domElement.addEventListener("click", handleClick);
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("resize", handleResize);
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerleave", handlePointerLeave);
      renderer.domElement.removeEventListener("click", handleClick);
      boxGeo.dispose();
      edgesGeo.dispose();
      passMat.dispose();
      failMat.dispose();
      errorMat.dispose();
      blackLine.dispose();
      renderer.dispose();
    };
  }, [positioned, webglOk, reducedMotion]);

  if (!webglOk || reducedMotion) {
    return <StaticSvgFallback positioned={positioned} onSelectCase={onSelectCase} />;
  }

  return (
    <div className="brutal-card bg-[#FAF3E3]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-black bg-[#72EFDD] px-4 py-2 text-xs font-bold uppercase">
        <span>
          {blocks.length} Cases — click yellow blocks to inspect
        </span>
        <span className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-3 w-3 border-2 border-black bg-[#7BF1A8]" /> Pass
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-3 w-3 border-2 border-black bg-[#FFE03D]" /> Fail (click)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-3 w-3 border-2 border-black bg-[#FF7B7B]" /> Error
          </span>
        </span>
      </div>

      <div
        ref={containerRef}
        className="relative h-[260px] w-full select-none"
        aria-label="Interactive WebGL wall of test cases"
      />

      {hoveredInfo && (
        <div
          className="pointer-events-none absolute z-10 border-[3px] border-black bg-[#FFE03D] px-2.5 py-1 text-xs font-bold uppercase text-black"
          style={{
            left: Math.min(hoveredInfo.x + 12, 600),
            top: Math.max(hoveredInfo.y + 18, 42),
          }}
        >
          {hoveredInfo.caseId} · {hoveredInfo.status} →
        </div>
      )}
    </div>
  );
}
