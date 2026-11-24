import React from 'react';
import {Composition} from 'remotion';
import {HealthVideo} from './HealthVideo.jsx';

export const COMPOSITION_ID='HealthVideo';

// The composition is driven entirely by input props built by render.mjs from scene-plan.json and
// asset-manifest.json (see lib/timeline.mjs buildInputProps). These defaults only keep the Studio from crashing.
const emptyProps={fps:30,width:1920,height:1080,durationInFrames:30,layers:[],audio:[],captions:[],burnCaptions:false,closing:{disclaimer:'',sources:[]},cornerLabel:'',sourcesLabel:''};

export const Root=()=>(
 <Composition
  id={COMPOSITION_ID}
  component={HealthVideo}
  defaultProps={emptyProps}
  width={1920}
  height={1080}
  fps={30}
  durationInFrames={30}
  calculateMetadata={({props})=>({durationInFrames:Math.max(1,props.durationInFrames),fps:props.fps,width:props.width,height:props.height})}
 />
);
