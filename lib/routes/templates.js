import * as data from '../data/index.js';
import {shapes} from '../schema.js';
import {crud} from './crud.js';

export const templates = (req, res, args) => crud(req, res, data.templates, shapes.template, args);
