#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Draws the wallpaper that comes with Orchard, light and dark: folded sheets, lit along their edges.

Usage: folds.py WIDTH HEIGHT NAME      (needs numpy, scipy and Pillow; writes NAME-light.jpg and NAME-dark.jpg)

The pictures in this folder were made with: folds.py 5120 3200 folds
"""
import sys, numpy as np
from PIL import Image
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter
W,H=int(sys.argv[1]),int(sys.argv[2])
y,x=np.mgrid[0:H,0:W].astype(np.float32); u=x/W; v=y/H
c=lambda h: np.array([int(h[i:i+2],16)/255 for i in (0,2,4)],np.float32)
# right edge of every sheet as x for a height, back to front (drawn right to left)
E=[([-.1,.30,.70,1.1],[1.22,1.00,.90,1.16]),
   ([-.1,.28,.68,1.1],[1.12,.80,.70,1.02]),
   ([-.1,.30,.66,1.1],[.93,.66,.44,.74]),
   ([-.1,.26,.64,1.1],[.50,.46,.23,.42]),
   ([-.1,.30,.62,1.1],[.10,.24,.10,-.02])]
light=dict(shadow=.45,bg=('e9eef0','a9bcc4'),rim='fffdf6',rimw=1.0,sheets=[('e6edf0','6d8592'),('ece6ee','5f5a80'),('fff1e4','8a6a62'),('ffe7c4','9c6c42'),('fbd59a','8a552a')])
dark=dict(shadow=.70,bg=('53679c','141a34'),rim='c4bfff',rimw=.8,sheets=[('46598f','0a0f22'),('413f7c','0b0b1c'),('4d4488','0e0c1c'),('4a3f7a','0d0b18'),('43386c','0b0913')])
def make(p):
    img=c(p['bg'][0])*(1-v[...,None])+c(p['bg'][1])*v[...,None]
    for (ys,xs),(hi,lo) in zip(E,p['sheets']):
        f=CubicSpline(ys,xs); e=f(v[:,0]).astype(np.float32); s=np.gradient(e,1/H)*(H/W)
        d=(e[:,None]-u)*W/np.sqrt(1+(s[:,None]*W/H)**2)/W      # distance to the edge, inside is positive
        t=np.clip(d/.34,0,1); shade=np.exp(-(t*2.3)**1.35)
        turn=.60+.40*np.cos((v-.34)*4.6+e[:,None]*2.2-u*1.2)            # the light moves along the fold
        col=c(lo)+(c(hi)-c(lo))*(shade*turn)[...,None]
        shadow=np.exp(-np.clip(-d,0,None)/.085)*(d<0)*p['shadow']       # on what lies behind
        img=img*(1-shadow[...,None])
        a=np.clip(d*W/1.4+.5,0,1)[...,None]
        img=img*(1-a)+col*a
        w=W/3840
        rim=np.exp(-((d*W-3.0*w)/(2.4*w))**2)*.95+np.exp(-np.clip(d*W-3*w,0,None)/(26*w))*(d>0)*.20
        img=img+(c(p['rim'])-img)*np.clip(rim*p['rimw']*(.55+.45*turn),0,1)[...,None]
    img=img+(gaussian_filter(np.random.default_rng(7).normal(size=(H,W)),.7)*.006)[...,None]   # against banding
    return Image.fromarray((np.clip(img,0,1)*255+.5).astype(np.uint8))
if __name__ == '__main__':
    for n, p in (('light', light), ('dark', dark)):
        make(p).save(f'{sys.argv[3]}-{n}.jpg', quality=93, subsampling=0)
