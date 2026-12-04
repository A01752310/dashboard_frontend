import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { buildCisco1841 } from '../src/twin/hardware/cisco1841.js';
import { buildCatalyst2960 } from '../src/twin/hardware/catalyst2960.js';
import { buildFirepower1010 } from '../src/twin/hardware/firepower1010.js';

function fixture(build) {
  const group = new Group();
  const materials = Object.fromEntries(['black','dark','metal','lightMetal'].map(k=>[k,new MeshStandardMaterial()]));
  const box = (parent, size, pos, material) => {
    const mesh = new Mesh(new BoxGeometry(...size),material);
    mesh.position.set(...pos);
    parent.add(mesh);
    return mesh;
  };
  const model = build(group,box,materials);
  const bounds = new Box3().setFromObject(group);
  assert.ok(!bounds.isEmpty());
  assert.ok(Math.abs(bounds.min.y) < 0.025);
  assert.ok(model.labelAnchor.every(Number.isFinite));
  assert.ok(model.labelAnchor[1] >= bounds.max.y - 0.02);
  return {group, bounds, ports: model.ports};
}

function validPorts(ports, expected) {
  assert.deepEqual(Object.keys(ports).sort(), expected.sort());
  for(const port of Object.values(ports)) assert.ok(port.length === 3 && port.every(Number.isFinite));
}

function jackAlignment(group, ports, ids) {
  for(const key of ids) {
    const jack=group.getObjectByName('jack-'+key);
    assert.ok(jack, key);
    const center=new Box3().setFromObject(jack).getCenter(new Vector3());
    const [x,y,z]=ports[key];
    assert.ok(Math.abs(x-center.x)<0.018 && Math.abs(y-center.y)<0.018 && Math.abs(z-center.z)<0.065, key);
  }
}

test('1841: two physical sockets on back and symbolic tunnel anchors',()=>{
  const {group,ports}=fixture(buildCisco1841);
  validPorts(ports,['fa00','fa01','tunnel0','tunnel10']);
  jackAlignment(group,ports,['fa00','fa01']);
  assert.ok(ports.fa00[2]<0 && ports.fa01[2]<0);
  assert.ok(ports.tunnel0[1]>ports.fa00[1] && ports.tunnel10[1]>ports.fa01[1]);
});

test('2960-24TT-L: 24+2 visual jacks, approved connector subset and orientation',()=>{
  const {group,ports,bounds}=fixture(buildCatalyst2960);
  const ids=['fa01','fa02','fa04','fa05','fa10','fa12','gi01'];
  validPorts(ports,ids);
  jackAlignment(group,ports,ids);
  const jacks=group.children.filter(node=>/^(?:jack-(?:fa\d+|gi01)|deco-jack-(?:p\d+|upp2))$/.test(node.name));
  assert.equal(new Set(jacks.map(node=>node.name)).size,26);
  const boxes=jacks.map(node=>new Box3().setFromObject(node));
  assert.ok(boxes.every((a,i)=>boxes.slice(i+1).every(b=>!a.intersectsBox(b))));
  assert.ok(ports.fa01[1]>ports.fa02[1] && ports.fa02[0]<ports.fa04[0]);
  assert.ok(ports.fa12[0]<ports.gi01[0] && ports.gi01[2]>0);
  assert.ok(bounds.getSize(new Vector3()).x>2.4);
});

test('Firepower 1010: actual rear panel 2/4 order, markers transform with the chassis',()=>{
  const {group,ports,bounds}=fixture(buildFirepower1010);
  validPorts(ports,['e12','e14']);
  jackAlignment(group,ports,['e12','e14']);
  assert.ok(ports.e12[0]>ports.e14[0] && ports.e12[2]<0 && ports.e14[2]<0);
  const jacks=[];
  group.traverse(node=>{if(/^(?:jack-e1[24]|deco-jack-p0[135678])$/.test(node.name))jacks.push(node.name)});
  assert.equal(new Set(jacks).size,8);
  assert.ok(bounds.getSize(new Vector3()).x<1.2);
  group.rotation.y=Math.PI;
  group.position.set(4,2,9);
  const world=group.localToWorld(new Vector3(...ports.e14));
  assert.ok(world.z>9 && world.y>2);
});
