import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type { Points } from 'three';

import { createSnowfall } from './snow';

const vertexShader = `
  attribute vec4 flake;
  uniform float pixels;
  varying vec3 detail;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * view;
    gl_PointSize = max(1.5, flake.x * pixels / -view.z);
    detail = flake.yzw;
  }
`;

const fragmentShader = `
  varying vec3 detail;
  uniform float time;
  void main() {
    vec2 p = gl_PointCoord * 2. - 1.;
    float r = length(p);
    vec3 color = vec3(.84, .94, 1.);
    float mask = 1. - smoothstep(.2, 1., r);
    if (detail.y < .5) {
      mask = 1. - smoothstep(.18, 1., length(vec2(1.65 * p.x + .38 * p.y, p.y)));
    } else if (detail.y > 3.5) {
      // A crisp, irregular crust with a cool shadow under the sunlit edge.
      float a = atan(p.y, p.x) + detail.z;
      float edge = r + .09 * sin(5. * a) + .05 * sin(9. * a);
      float aa = max(.025, .5 * fwidth(edge));
      mask = 1. - smoothstep(.83 - aa, .83 + aa, edge);
      color = mix(vec3(.58, .76, .91), vec3(.9, .96, 1.), 1. - smoothstep(-.1, .85, p.y));
    } else if (detail.y > 2.5) {
      mask = exp(-3.5 * r * r) * (1. - smoothstep(.75, 1., r));
    } else if (detail.y > 1.5) {
      // Fold the crystal into six arms, each with a pair of branches.
      float angle = atan(p.y, p.x) + detail.z + .7 * time * sin(detail.z);
      float a = abs(mod(angle + .523599, 1.047198) - .523599);
      vec2 arm = r * vec2(cos(a), sin(a));
      float branch = abs(arm.x - arm.y - .43) + max(0., arm.y - .22);
      mask = (1. - smoothstep(.025, .15, min(arm.y, branch))) * (1. - smoothstep(.76, 1., r));
    }
    gl_FragColor = vec4(color, mask * detail.x);
  }
`;

export function Snowfall() {
  const points = useRef<Points>(null);
  const snow = useMemo(() => createSnowfall(), []);

  useFrame(({ camera, gl, size }, delta) => {
    const cloud = points.current;
    if (!cloud || delta <= 0 || !size.width || !size.height) return;
    cloud.quaternion.copy(camera.quaternion);
    snow.update(camera, gl.domElement.height, delta);
    cloud.geometry.attributes.position.needsUpdate = true;
    cloud.geometry.attributes.flake.needsUpdate = true;
  });

  return (
    <points ref={points} frustumCulled={false} renderOrder={1}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[snow.positions, 3]} />
        <bufferAttribute attach="attributes-flake" args={[snow.details, 4]} />
      </bufferGeometry>
      <shaderMaterial
        transparent
        depthWrite={false}
        args={[snow.material]}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
      />
    </points>
  );
}
