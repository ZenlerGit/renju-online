export interface Layer {
  texture: string;
  blend: 'add' | 'alpha';
  data: Float32Array;
  count: number;
}

export interface Renderer {
  kind: 'webgl2' | 'canvas2d';
  draw(layers: Layer[], w: number, h: number): void;
  destroy(): void;
}
